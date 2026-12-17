/**
 * The codes a {@link ChartGLError} can carry.
 *
 * - `INVALID_DATA`: data, a data operation or a chart option was rejected. Examples are columns
 *   of unequal length, an out-of-order batch on an ordered store, an insertion in the middle of
 *   a store, a series id that is already in use, or a negative padding.
 * - `CHART_DISPOSED`: a chart method such as `update()`, or a series method, was called after
 *   the chart was disposed. Thrown in development builds only: production builds ignore the call.
 *   Provisional: the code may be renamed before 1.0.
 * - `PLUGIN_NAME_CONFLICT`: two plugins in one chart's plugin array share a name. Development
 *   builds throw it; production builds skip the later plugin and report it.
 * - `INVALID_PLUGIN`: a plugin definition is malformed, or a `chart-type` plugin doesn't
 *   implement both `hitTest` and `legendItems`. Development builds throw it; production builds
 *   skip the plugin and report it. Provisional: the code may be renamed before 1.0.
 * - `PLUGIN_FAILED`: a plugin's own code threw: its `install`, `update` or `dispose`, a listener
 *   it registered, or a contract method. The original error is the `cause`. Reported through the
 *   chart's `error` event. Provisional: the code may be renamed before 1.0.
 * - `COORDINATE_CONFLICT`: the chart-type plugins don't agree on a coordinate system: some are
 *   Cartesian-only and others polar-only, or a polar chart has more than one chart-type plugin.
 *   Development builds throw it before the plugin array is applied. Production builds keep the
 *   coordinate system of the first chart-type plugin, skip the conflicting ones and report each.
 * - `UNSUPPORTED_COORDINATES`: a plugin doesn't support the chart's coordinate system, such as a
 *   Cartesian-only zoom plugin on a pie chart. Development builds throw it before the plugin array
 *   is applied; production builds skip the plugin and report it. Provisional: the code may be
 *   renamed before 1.0.
 * - `SCALE_DOMAIN_MUTATED`: a viewport scale's domain was changed directly, with `domain(...)` or
 *   `nice()`, instead of through a viewport request. Development builds only: the call throws it,
 *   or, when the change is found later, it's reported through the `error` event. Provisional: the
 *   code may be renamed before 1.0.
 * - `WEBGL2_UNAVAILABLE`: a plugin asked for GPU access, and the browser or device can't provide a
 *   WebGL2 context. Reported once per chart through the `error` event. The requesting plugin
 *   isn't installed, the chart's other plugins keep working, and later GPU requests on that chart
 *   fail with the same error without trying again.
 * - `CONTEXT_LOST`: the browser dropped the chart's WebGL context, after a driver reset or because
 *   the page has too many live contexts. Reported through the `error` event, once per loss. The
 *   chart's state is `context-lost` until the browser restores the context, and then GPU drawing
 *   resumes, rebuilt from the data stores.
 * - `DATA_TOO_LARGE`: data doesn't fit on the GPU: it exceeds a device limit, such as the maximum
 *   texture size, or the GPU ran out of memory allocating it. Nothing is allocated for it, and the
 *   chart keeps rendering everything else.
 * - `WEBGL_ERROR`: WebGL reported a failure: a shader didn't compile or a program didn't link (the
 *   message carries the log), a program lacks a uniform it's used with, or `gl.getError()`
 *   reported an error after a frame. Compile, link and frame errors are only checked with the
 *   chart's `debugWebGL` option on. Provisional: the code may be renamed before 1.0.
 *
 * Later releases add codes to this union. While the package is at 0.x, a minor release may add one.
 */
export type ChartGLErrorCode =
  | 'INVALID_DATA'
  | 'CHART_DISPOSED'
  | 'PLUGIN_NAME_CONFLICT'
  | 'INVALID_PLUGIN'
  | 'PLUGIN_FAILED'
  | 'COORDINATE_CONFLICT'
  | 'UNSUPPORTED_COORDINATES'
  | 'SCALE_DOMAIN_MUTATED'
  | 'WEBGL2_UNAVAILABLE'
  | 'CONTEXT_LOST'
  | 'DATA_TOO_LARGE'
  | 'WEBGL_ERROR';

/**
 * The single error type chart-gl throws or reports. Branch on {@link ChartGLError.code}, not on
 * the message, which is for people and may change between releases.
 *
 * Messages identify the store, column, series or plugin involved. They never contain data
 * values or labels, because series data can be sensitive in the host application.
 *
 * @example
 * ```ts
 * try {
 *   store.append(batch);
 * } catch (error) {
 *   if (error instanceof ChartGLError && error.code === 'INVALID_DATA') {
 *     // reject the batch in the host application
 *   }
 * }
 * ```
 */
export class ChartGLError extends Error {
  /** Always `'ChartGLError'`. */
  override readonly name = 'ChartGLError';

  /** What kind of failure this is. Stable across releases, unlike the message. */
  readonly code: ChartGLErrorCode;

  /**
   * @param code - What kind of failure this is.
   * @param message - A description for people. It must not contain data values or labels.
   * @param options - Standard error options, such as the `cause`.
   */
  constructor(code: ChartGLErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}
