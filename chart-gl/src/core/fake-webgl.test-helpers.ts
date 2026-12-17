// A stubbed WebGL2 context for the GPU layer's tests (FEAT-007 §8: unit tests run against a stubbed
// context). happy-dom has no WebGL, so `HTMLCanvasElement.prototype.getContext` is replaced. Calls
// are logged in order; losing and restoring the context dispatches the canvas events synchronously,
// where browsers queue them. Excluded from the package build.
import { vi, type Mock } from 'vitest';

/** The WebGL constants the core and the gl helpers use, with WebGL's values. */
const CONSTANTS = {
  NO_ERROR: 0,
  INVALID_ENUM: 0x0500,
  INVALID_VALUE: 0x0501,
  INVALID_OPERATION: 0x0502,
  OUT_OF_MEMORY: 0x0505,
  CONTEXT_LOST_WEBGL: 0x9242,
  COLOR_BUFFER_BIT: 0x4000,
  SCISSOR_TEST: 0x0c11,
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  MAX_TEXTURE_SIZE: 0x0d33,
  MAX_3D_TEXTURE_SIZE: 0x8073,
  MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
  MAX_RENDERBUFFER_SIZE: 0x84e8,
  MAX_TEXTURE_IMAGE_UNITS: 0x8872,
  MAX_VERTEX_ATTRIBS: 0x8869,
  TEXTURE_2D: 0x0de1,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  ARRAY_BUFFER: 0x8892,
  STATIC_DRAW: 0x88e4,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  UNSIGNED_BYTE: 0x1401,
  RG32F: 0x8230,
} as const;

/** What `getParameter` reports for the limits, unless a test overrides it. */
const DEFAULT_PARAMETERS: Readonly<Record<number, number>> = {
  [CONSTANTS.MAX_TEXTURE_SIZE]: 16384,
  [CONSTANTS.MAX_3D_TEXTURE_SIZE]: 2048,
  [CONSTANTS.MAX_ARRAY_TEXTURE_LAYERS]: 2048,
  [CONSTANTS.MAX_RENDERBUFFER_SIZE]: 16384,
  [CONSTANTS.MAX_TEXTURE_IMAGE_UNITS]: 16,
  [CONSTANTS.MAX_VERTEX_ATTRIBS]: 16,
};

/** A shader source containing this fails to compile, with {@link SHADER_ERROR_LOG} as its log. */
export const SHADER_SYNTAX_ERROR = 'SYNTAX_ERROR';
export const SHADER_ERROR_LOG = "ERROR: 0:3: 'SYNTAX_ERROR' : syntax error";

/** A GPU object the stub created: `buffer#1`, `texture#2`, … */
export interface FakeGpuObject {
  readonly label: string;
}

/** One stubbed context and its canvas. */
export interface FakeGl {
  /** The stub, typed as the real thing. */
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  /**
   * Every call made on the stub, in order, as `name(arg, …)`. GPU objects show as their label.
   * Tests may push their own entries, such as a plugin's draw, to check ordering.
   */
  readonly log: string[];
  /** Every object passed to a `delete*` call, in order. */
  readonly deleted: FakeGpuObject[];
  /** The `WEBGL_lose_context` extension's two methods. */
  readonly loseContextExtension: { readonly loseContext: Mock<() => void>; readonly restoreContext: Mock<() => void> };
  /** The mock behind one of the stub's methods. */
  fn(name: string): Mock;
  /** Error flags the next `getError()` calls return, in order. */
  queueErrors(...codes: number[]): void;
  /** Log entries named `name`, such as `clear`, ignoring the arguments. */
  entries(name: string): string[];
  /** The bytes last uploaded into `texture` with `texSubImage2D`, or `undefined`. */
  textureData(texture: WebGLTexture | null): Uint8Array | undefined;
}

/** How the stubbed browser behaves. */
export interface FakeWebGLSetup {
  /** Whether `getContext('webgl2')` returns a context; `false` returns `null`. Defaults to `true`. */
  readonly available?: boolean;
  /** Whether `getContext` throws instead. */
  readonly throws?: boolean;
  /** Overrides `getParameter` results, such as a small `MAX_TEXTURE_SIZE`. */
  readonly parameters?: Readonly<Record<number, number>>;
  /** Whether new contexts start lost. */
  readonly startLost?: boolean;
}

/** The stubbed browser: every context created, and the `getContext` mock. */
export interface FakeWebGL {
  readonly contexts: FakeGl[];
  readonly getContext: Mock;
  readonly constants: typeof CONSTANTS;
}

function format(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'label' in value) return String(value.label);
  if (ArrayBuffer.isView(value)) return `${value.constructor.name}(${value.byteLength})`;
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(3);
  if (typeof value === 'string') return JSON.stringify(value.length > 20 ? `${value.slice(0, 20)}…` : value);
  return String(value);
}

function createFakeGl(canvas: HTMLCanvasElement, setup: FakeWebGLSetup): FakeGl {
  const log: string[] = [];
  const deleted: FakeGpuObject[] = [];
  const fns = new Map<string, Mock>();
  const queued: number[] = [];
  const sources = new Map<FakeGpuObject, string>();
  const textureData = new Map<FakeGpuObject, Uint8Array>();
  let boundTexture: FakeGpuObject | null = null;
  const parameters = { ...DEFAULT_PARAMETERS, ...setup.parameters };
  let lost = setup.startLost === true;
  let lossReported = false;
  let restorable = false;
  let nextId = 1;

  const object = (kind: string): FakeGpuObject => ({ label: `${kind}#${nextId++}` });
  const method = <TArgs extends unknown[], TResult>(name: string, impl: (...args: TArgs) => TResult) => {
    const mock = vi.fn((...args: TArgs) => {
      log.push(`${name}(${args.map(format).join(', ')})`);
      return impl(...args);
    });
    fns.set(name, mock);
    return mock;
  };
  const noop = (name: string) => method(name, () => undefined);
  const create = (name: string, kind: string) => method(name, () => object(kind));
  const remove = (name: string) =>
    method(name, (target: FakeGpuObject | null) => {
      if (target !== null) deleted.push(target);
    });

  const loseContextExtension = {
    loseContext: vi.fn(() => {
      if (lost) return;
      lost = true;
      lossReported = false;
      const event = new Event('webglcontextlost', { cancelable: true });
      canvas.dispatchEvent(event);
      restorable = event.defaultPrevented;
    }),
    restoreContext: vi.fn(() => {
      if (!lost || !restorable) return;
      lost = false;
      canvas.dispatchEvent(new Event('webglcontextrestored'));
    }),
  };

  const gl: Record<string, unknown> = {
    ...CONSTANTS,
    canvas,
    isContextLost: vi.fn(() => lost),
    getParameter: method('getParameter', (name: number) => (lost ? null : (parameters[name] ?? null))),
    getExtension: method('getExtension', (name: string) =>
      !lost && name === 'WEBGL_lose_context' ? loseContextExtension : null,
    ),
    getError: method('getError', () => {
      if (lost && !lossReported) {
        lossReported = true;
        return CONSTANTS.CONTEXT_LOST_WEBGL;
      }
      return lost ? CONSTANTS.NO_ERROR : (queued.shift() ?? CONSTANTS.NO_ERROR);
    }),
    viewport: noop('viewport'),
    scissor: noop('scissor'),
    enable: noop('enable'),
    disable: noop('disable'),
    clearColor: noop('clearColor'),
    clear: noop('clear'),
    createBuffer: create('createBuffer', 'buffer'),
    createTexture: create('createTexture', 'texture'),
    createProgram: create('createProgram', 'program'),
    createVertexArray: create('createVertexArray', 'vertex-array'),
    createFramebuffer: create('createFramebuffer', 'framebuffer'),
    createShader: method('createShader', () => (lost ? null : object('shader'))),
    deleteBuffer: remove('deleteBuffer'),
    deleteTexture: remove('deleteTexture'),
    deleteProgram: remove('deleteProgram'),
    deleteShader: remove('deleteShader'),
    deleteVertexArray: remove('deleteVertexArray'),
    deleteFramebuffer: remove('deleteFramebuffer'),
    deleteRenderbuffer: remove('deleteRenderbuffer'),
    deleteSampler: remove('deleteSampler'),
    deleteQuery: remove('deleteQuery'),
    deleteTransformFeedback: remove('deleteTransformFeedback'),
    shaderSource: method('shaderSource', (shader: FakeGpuObject, source: string) => {
      sources.set(shader, source);
    }),
    compileShader: noop('compileShader'),
    getShaderParameter: method('getShaderParameter', (shader: FakeGpuObject) =>
      lost ? null : !(sources.get(shader) ?? '').includes(SHADER_SYNTAX_ERROR),
    ),
    getShaderInfoLog: method('getShaderInfoLog', (shader: FakeGpuObject) =>
      (sources.get(shader) ?? '').includes(SHADER_SYNTAX_ERROR) ? `${SHADER_ERROR_LOG}\n` : '',
    ),
    attachShader: noop('attachShader'),
    detachShader: noop('detachShader'),
    linkProgram: noop('linkProgram'),
    getProgramParameter: method('getProgramParameter', () => (lost ? null : true)),
    getProgramInfoLog: method('getProgramInfoLog', () => ''),
    getUniformLocation: method('getUniformLocation', (_program: FakeGpuObject, name: string) =>
      lost ? null : { label: `uniform:${name}` },
    ),
    useProgram: noop('useProgram'),
    bindBuffer: noop('bindBuffer'),
    bufferData: noop('bufferData'),
    bindTexture: method('bindTexture', (_target: number, texture: FakeGpuObject | null) => {
      boundTexture = texture;
    }),
    texSubImage2D: method('texSubImage2D', (...args: unknown[]) => {
      const data = args[8];
      if (!lost && boundTexture !== null && data instanceof Uint8Array) textureData.set(boundTexture, data.slice());
    }),
    texStorage2D: noop('texStorage2D'),
    texParameteri: noop('texParameteri'),
  };

  return {
    gl: gl as unknown as WebGL2RenderingContext,
    canvas,
    log,
    deleted,
    loseContextExtension,
    fn(name) {
      const mock = fns.get(name);
      if (mock === undefined) throw new Error(`the fake WebGL context has no method ${name}`);
      return mock;
    },
    queueErrors(...codes) {
      queued.push(...codes);
    },
    entries(name) {
      return log.filter((entry) => entry.startsWith(`${name}(`));
    },
    textureData(texture) {
      return texture === null ? undefined : textureData.get(texture as unknown as FakeGpuObject);
    },
  };
}

/**
 * Replaces `HTMLCanvasElement.prototype.getContext` so `'webgl2'` returns a stub. Restored by
 * `resetChartTestEnvironment()`, which restores every mock.
 */
export function installFakeWebGL(setup: FakeWebGLSetup = {}): FakeWebGL {
  const contexts: FakeGl[] = [];
  const byCanvas = new WeakMap<HTMLCanvasElement, FakeGl>();
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
      if (setup.throws === true) throw new Error('WebGL is blocked');
      if (contextId !== 'webgl2' || setup.available === false) return null;
      let fake = byCanvas.get(this);
      if (fake === undefined) {
        fake = createFakeGl(this, setup);
        byCanvas.set(this, fake);
        contexts.push(fake);
      }
      return fake.gl as unknown as RenderingContext;
    } as unknown as HTMLCanvasElement['getContext']);
  return { contexts, getContext: getContext as unknown as Mock, constants: CONSTANTS };
}
