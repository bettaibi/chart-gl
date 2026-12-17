# gl/

WebGL2 helpers: programs, textures and buffers, colormap LUTs, device limits.

- `gpu-device.ts`: the `GpuDevice` contract the helpers run against (the chart's context, limits, `debugWebGL` flag and resource registry), device-limit queries and resource deletion.
- `program.ts`: shader compilation and program linking, with compile and link checks when `debugWebGL` is on.
- `resources.ts`: texture and buffer allocation, with size checks against the device limits before allocation.
- `color-lut.ts`: RGBA8 bytes for a list of colours and the 1-pixel-high lookup texture built from them (FEAT-008). The core's theme resolves the colours and keeps the palette and colormap LUTs it hands plugins in step with the theme and the context.

The chart's WebGL2 surface itself, and context-loss recovery, live in `core/gpu-layer.ts` (FEAT-007). These helpers are internal to the package: renderers import them and pass the plugin's `PluginGpu` (which is a `GpuDevice`) as the device.

- May import: `gl/`, `data/`.
- Must not import: React, `core/`, `renderers/`.

Enforced by lint (`lint/config.js`). See Architecture §7.
