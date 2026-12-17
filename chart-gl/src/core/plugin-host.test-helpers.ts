// Test plugins and pointer helpers shared by the plugin host's and the GPU layer's tests. Excluded
// from the package build.
import { vi } from 'vitest';

import type {
  ChartTypePlugin,
  ChartTypePluginInstance,
  FeaturePlugin,
  HitTestResult,
  LegendItem,
  PluginContext,
  PluginGpu,
  PluginInstance,
  PlotPoint,
  PointSelection,
  SelectionRegion,
  SelectionStyle,
  SeriesState,
} from './plugin-api.js';

/** Every install, update and dispose of the test plugins, in order, as `"<verb> <name>"`. */
export type LifecycleLog = string[];

/** What a test plugin's install does besides logging, and what it returns. */
export interface TestPluginSetup<TOptions extends object> {
  readonly type?: string;
  readonly kind?: 'interaction' | 'decoration';
  readonly options?: TOptions;
  readonly log?: LifecycleLog;
  /** Runs in install, after logging. Its return value's fields are merged into the instance. */
  readonly install?: (ctx: PluginContext) => Partial<PluginInstance<unknown, TOptions>> | void;
  /** Whether the instance implements `update`. Defaults to `true`. */
  readonly updatable?: boolean;
}

/** An interaction plugin whose lifecycle is logged and whose contexts are kept. */
export function testPlugin<const TName extends string, TOptions extends object = object>(
  name: TName,
  setup: TestPluginSetup<TOptions> = {},
): FeaturePlugin<TName, unknown, TOptions> & { readonly contexts: PluginContext[] } {
  const contexts: PluginContext[] = [];
  const { log, updatable = true } = setup;
  return {
    name,
    type: setup.type ?? 'testPlugin',
    kind: setup.kind ?? 'interaction',
    supportedCoordinates: ['cartesian'],
    options: setup.options,
    contexts,
    install(ctx) {
      contexts.push(ctx);
      log?.push(`install ${name}`);
      const extra = setup.install?.(ctx) ?? {};
      const instance: PluginInstance<unknown, TOptions> = {
        dispose: () => log?.push(`dispose ${name}`),
        ...extra,
      };
      if (updatable && instance.update === undefined) {
        return { ...instance, update: (options: TOptions) => log?.push(`update ${name} ${JSON.stringify(options)}`) };
      }
      return instance;
    },
  };
}

/** What a test chart type returns from its contracts. */
export interface TestChartTypeSetup {
  readonly type?: string;
  readonly log?: LifecycleLog;
  readonly series?: readonly string[];
  readonly options?: object;
  /** Defaults to accepting every series. */
  readonly accepts?: (series: SeriesState) => boolean;
  readonly hits?: (pointer: PlotPoint) => readonly HitTestResult[];
  readonly items?: () => readonly LegendItem[];
  readonly install?: (ctx: PluginContext) => void;
  /** Implements the optional `hitTestRegion` contract (FEAT-024) when given. */
  readonly regions?: (region: SelectionRegion) => PointSelection;
  /** Implements the optional `setSelection` contract (FEAT-024) when given. */
  readonly selections?: (selection: PointSelection | null, style: SelectionStyle) => void;
}

/** A chart-type plugin with spied contracts. */
export function testChartType<const TName extends string>(name: TName, setup: TestChartTypeSetup = {}) {
  const hitTest = vi.fn<(pointer: PlotPoint) => readonly HitTestResult[]>(setup.hits ?? (() => []));
  const legendItems = vi.fn<() => readonly LegendItem[]>(setup.items ?? (() => []));
  const contexts: PluginContext[] = [];
  const definition: ChartTypePlugin<TName> & {
    readonly hitTest: typeof hitTest;
    readonly legendItems: typeof legendItems;
    readonly contexts: PluginContext[];
  } = {
    name,
    type: setup.type ?? 'testChartType',
    kind: 'chart-type',
    supportedCoordinates: ['cartesian'],
    series: setup.series,
    options: setup.options,
    accepts: setup.accepts ?? (() => true),
    hitTest,
    legendItems,
    contexts,
    install(ctx): ChartTypePluginInstance {
      contexts.push(ctx);
      setup.log?.push(`install ${name}`);
      setup.install?.(ctx);
      const { regions, selections } = setup;
      return {
        hitTest: (pointer) => hitTest(pointer),
        legendItems: () => legendItems(),
        update: (options) => setup.log?.push(`update ${name} ${JSON.stringify(options)}`),
        dispose: () => setup.log?.push(`dispose ${name}`),
        ...(regions === undefined ? {} : { hitTestRegion: (region: SelectionRegion) => regions(region) }),
        ...(selections === undefined
          ? {}
          : { setSelection: (selection: PointSelection | null, style: SelectionStyle) => selections(selection, style) }),
      };
    },
  };
  return definition;
}

/** A hit at plot position (`x`, `y`). */
export function hitAt(seriesId: string, index: number, x: number, y: number, distance = 0): HitTestResult {
  return { seriesId, index, values: { x: index, y: index }, position: { x, y }, distance };
}

/** The `PointerEvent` fields the tests set. */
export interface PointerInit {
  readonly x?: number;
  readonly y?: number;
  readonly pointerId?: number;
  readonly pointerType?: string;
  readonly button?: number;
  readonly isPrimary?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
}

/**
 * Dispatches a pointer event on `target`. happy-dom does no layout, so the event surface's box is
 * at 0, 0 and client coordinates are plot-area coordinates.
 */
export function pointer(target: EventTarget, type: string, init: PointerInit = {}): PointerEvent {
  const { x = 0, y = 0, pointerId = 1, pointerType = 'mouse', isPrimary = true, button = 0, ...modifiers } = init;
  const event = new PointerEvent(type, {
    bubbles: true,
    clientX: x,
    clientY: y,
    pointerId,
    pointerType,
    isPrimary,
    button,
    ...modifiers,
  });
  target.dispatchEvent(event);
  return event;
}

/** What a {@link gpuPlugin} does besides asking for GPU access and drawing. */
export interface GpuPluginSetup {
  readonly log?: LifecycleLog;
  /** Runs in install, after GPU access was granted. Its return value's fields join the instance. */
  readonly install?: (gpu: PluginGpu, ctx: PluginContext) => Partial<PluginInstance> | void;
  /** Runs in each frame listener. Defaults to marking the draw in the GL log as `useProgram(<name>)`. */
  readonly draw?: (gpu: PluginGpu) => void;
}

/** A plugin that asks for GPU access in install and draws in every frame. */
export function gpuPlugin<const TName extends string>(name: TName, setup: GpuPluginSetup = {}) {
  const granted: PluginGpu[] = [];
  const plugin = testPlugin(name, {
    log: setup.log,
    install: (ctx) => {
      const gpu = ctx.requestGpu();
      granted.push(gpu);
      const extra = setup.install?.(gpu, ctx);
      ctx.on('frame', () => (setup.draw ?? ((access) => markDraw(access, name)))(gpu));
      return extra;
    },
  });
  return Object.assign(plugin, { granted });
}

/** Logs a draw as `useProgram(<name>)` in the stub's call log. */
export function markDraw(gpu: PluginGpu, name: string): void {
  if (!gpu.contextLost) gpu.gl.useProgram({ label: name } as unknown as WebGLProgram);
}

/** A decoration that draws only SVG, counting its frames. */
export function svgPlugin<const TName extends string>(name: TName) {
  const frames = vi.fn();
  return Object.assign(
    testPlugin(name, { kind: 'decoration', install: (ctx) => ctx.on('frame', () => frames()) }),
    { frames },
  );
}
