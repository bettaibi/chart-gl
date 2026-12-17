// The heatmap renderer's shaders (FEAT-027). New code: time-chart has no heatmap.
//
// The matrix is one R32F texture, `columns` texels wide and `rows` high: texel (c, r) holds cell
// (r, c). Nothing is drawn per cell. One quad covers the part of the matrix in view, and each
// fragment finds its cell by index arithmetic from its data-space position, reads the value with
// `texelFetch` and colours it through the colormap lookup texture. The draw-call count is one per
// matrix, whatever its size (Architecture §12).
//
// Placement, in index space (AD-006): cell (r, c) covers x from c - 0.5 to c + 0.5, and y from
// p - 0.5 to p + 0.5, where p = -r when row 0 is at the top (uRowSign = -1) and p = r when it is at
// the bottom (uRowSign = 1).
//
// Each fragment samples the one cell under its centre. With more cells than pixels in view, cells
// between pixel centres are skipped, as nearest-neighbour image scaling does.

/** The heatmap's vertex shader: corner `gl_VertexID` of the visible part of the matrix. */
export const HEATMAP_VERTEX_SOURCE = `#version 300 es
// The quad to draw, in data space: (left, bottom, right, top).
uniform highp vec4 uBounds;
// The visible domains: (left, bottom) and 2 / (width, height) in data units.
uniform highp vec4 uView;
out highp vec2 vData;

void main() {
    // Corners 0, 1, 2, 3: bottom-left, bottom-right, top-left, top-right, as a triangle strip.
    vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
    vec2 data = mix(uBounds.xy, uBounds.zw, corner);
    vData = data;
    gl_Position = vec4((data - uView.xy) * uView.zw - 1.0, 0.0, 1.0);
}
`;

/** The heatmap's fragment shader: the cell's value through the colormap, premultiplied by alpha. */
export const HEATMAP_FRAGMENT_SOURCE = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uMatrix;
uniform mediump sampler2D uColormap;
// The matrix's columns and rows.
uniform ivec2 uSize;
// -1 when row 0 is at the top, 1 when it is at the bottom.
uniform float uRowSign;
// A value v maps to t = (v - x) * y + z on the colormap, clamped to [0, 1].
uniform vec3 uValueMap;
// The colormap texture's width in texels.
uniform float uLutSize;
uniform float uOpacity;
in highp vec2 vData;
out vec4 outColor;

void main() {
    int column = int(floor(vData.x + 0.5));
    int row = int(floor(uRowSign * vData.y + 0.5));
    if (column < 0 || row < 0 || column >= uSize.x || row >= uSize.y) discard;
    float value = texelFetch(uMatrix, ivec2(column, row), 0).r;
    // NaN and ±Infinity, such as masked positions, have every exponent bit set. Tested on the bits,
    // since compilers may fold isnan() and isinf() away. Such cells aren't drawn.
    if ((floatBitsToUint(value) & 0x7f800000u) == 0x7f800000u) discard;
    float t = clamp((value - uValueMap.x) * uValueMap.y + uValueMap.z, 0.0, 1.0);
    // Texel centres span the colormap: t = 0 reads the first texel's centre, t = 1 the last's.
    vec4 color = textureLod(uColormap, vec2((t * (uLutSize - 1.0) + 0.5) / uLutSize, 0.5), 0.0);
    float alpha = color.a * uOpacity;
    outColor = vec4(color.rgb * alpha, alpha);
}
`;
