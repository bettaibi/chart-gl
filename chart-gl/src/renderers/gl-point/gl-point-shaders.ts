// The point renderer's shaders (FEAT-023). New code: time-chart has no scatter renderer.
//
// Points live in the texture segments shared with gl-line, gl-area and gl-rect
// (renderers/point-segments), one texel per point: x (relative to the store's origin) in R and y in
// G, plus, when the point set reads per-point columns, its first colour source (a category index or
// a colour value) in B and the size value in A. A point set without such columns uploads RG32F
// textures, half the memory. A point set with a second colour source (FEAT-025) holds it in a
// companion R32F texture per segment, laid out like the data segment, so the colour can switch
// between the two sources with a uniform. A point whose x or y isn't finite is uploaded with
// x = +Infinity, which the vertex shader tests for exactly (comparisons with infinity are well
// defined, unlike NaN) and doesn't draw. A colour or size value that isn't finite is uploaded as
// +Infinity too: the point isn't drawn while that value colours or sizes it.
//
// Selection (FEAT-024, AD-014): an R8 mask texture per segment, laid out like the data segment, so
// a point's mask texel is at the same segment-local position as its data texel. While a selection
// is shown, a point whose mask texel is 0 has its alpha multiplied by uDimOpacity.
//
// Geometry: instanced. Each instance is one point, drawn as a four-vertex triangle strip, a square
// around the point's position whose corners come from `gl_VertexID`; the instance reads its texel at
// `uFirst + gl_InstanceID`. The draw-call count is one per texture segment, however many points there
// are (Architecture §12). The fragment shader cuts the square to a disc, anti-aliased over one
// device pixel.
//
// Visual state is uniforms and lookup textures only, never data (Architecture §10): the colour
// (uniform, palette LUT by category, or colormap LUT by value), the size (uniform, or a linear map of
// the size value), the opacity, and the category mask, an R8 texture in which a category whose texel
// is 0 is hidden, and the selection's dim opacity. Hidden and undrawable points are moved outside the clip volume, so they produce no
// fragments.
import { SEGMENT_WIDTH } from '../point-segments/point-segments.js';

/** The point's vertex shader. Vertex `c` of instance `i` is corner `c` of point `uFirst + i`. */
export const POINT_VERTEX_SOURCE = `#version 300 es
uniform highp sampler2D uDataPoints;
// The palette (by category) or the colormap (by value), per uColorMode.
uniform sampler2D uColorLut;
// One texel per category: 0 hides it. Categories at or beyond uMaskSize are shown.
uniform sampler2D uCategoryMask;
// One texel per point of this segment, at the point's position: 0 dims it (uSelectionMode 1).
uniform sampler2D uSelectionMask;
// The second colour source, one texel per point of this segment at the point's position (uColorSource 1).
uniform highp sampler2D uExtraPoints;
// CSS pixels per data unit, on x and y.
uniform vec2 uModelScale;
// Added to a point before scaling: moves the plot area's centre to 0.
uniform vec2 uModelTranslate;
// Clip-space units per CSS pixel: 2 / plot-area size.
uniform vec2 uProjectionScale;
// The segment-local position of instance 0.
uniform int uFirst;
// 0: uColor for every point. 1: the palette texel of the category at the colour source. 2: the
// colormap at the value at the colour source.
uniform int uColorMode;
// Where the colour source is read: 0, B of the point's texel; 1, R of its uExtraPoints texel.
uniform int uColorSource;
// The palette's width in texels; categories wrap around it, so colours repeat.
uniform int uLutSize;
uniform int uMaskSize;
// The colour value v maps to t = (v - x) * y + z, clamped to [0, 1], for the colormap.
uniform vec3 uColorMap;
// 0: every point uSize across. 1: the size value v in A maps to mix(z, w, clamp((v - x) * y, 0, 1)).
uniform int uSizeMode;
uniform vec4 uSizeMap;
// Diameters in CSS pixels.
uniform float uSize;
// CSS pixels per device pixel: the smallest diameter, and the anti-aliasing width.
uniform float uPixel;
// Red, green, blue and alpha, not premultiplied.
uniform vec4 uColor;
uniform float uOpacity;
// 0: no selection. 1: uSelectionMask says which points are selected. 2: every point is dimmed.
uniform int uSelectionMode;
// What an unselected point's alpha is multiplied by while a selection is shown.
uniform float uDimOpacity;

out vec2 vOffset;
flat out float vRadius;
flat out float vPixel;
flat out vec4 vColor;

const int TEX_WIDTH = ${SEGMENT_WIDTH};

void main() {
    int index = uFirst + gl_InstanceID;
    // x, y, colour source, size value.
    vec4 point = texelFetch(uDataPoints, ivec2(index % TEX_WIDTH, index / TEX_WIDTH), 0);
    float largest = uintBitsToFloat(0x7f7fffffu);
    bool hidden = point.x > largest || point.x < -largest || point.y > largest || point.y < -largest;

    vec4 color = uColor;
    if (uColorMode != 0) {
        float value = uColorSource == 1
            ? texelFetch(uExtraPoints, ivec2(index % TEX_WIDTH, index / TEX_WIDTH), 0).r
            : point.z;
        if (value > largest || value < -largest) {
            // Not a finite value: the point has no colour, so it isn't drawn.
            hidden = true;
        } else if (uColorMode == 1) {
            int category = int(value);
            if (category < uMaskSize && texelFetch(uCategoryMask, ivec2(category, 0), 0).r < 0.5) hidden = true;
            color = texelFetch(uColorLut, ivec2(category % uLutSize, 0), 0);
        } else {
            float t = clamp((value - uColorMap.x) * uColorMap.y + uColorMap.z, 0.0, 1.0);
            color = textureLod(uColorLut, vec2((t * 255.0 + 0.5) / 256.0, 0.5), 0.0);
        }
    }
    float diameter = uSize;
    if (uSizeMode == 1) {
        if (point.w > largest || point.w < -largest) hidden = true;
        diameter = mix(uSizeMap.z, uSizeMap.w, clamp((point.w - uSizeMap.x) * uSizeMap.y, 0.0, 1.0));
    }
    float alpha = color.a * uOpacity;
    if (uSelectionMode == 2 ||
        (uSelectionMode == 1 && texelFetch(uSelectionMask, ivec2(index % TEX_WIDTH, index / TEX_WIDTH), 0).r < 0.5)) {
        alpha *= uDimOpacity;
    }

    vPixel = uPixel;
    if (hidden || !(alpha > 0.0) || !(diameter > 0.0)) {
        // Outside the clip volume: the point produces no fragments.
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vOffset = vec2(0.0);
        vRadius = 0.0;
        vColor = vec4(0.0);
        return;
    }
    // At least one device pixel across, so a dense cloud of tiny points still rasterizes.
    float radius = max(diameter, uPixel) * 0.5;
    // The square reaches half a device pixel past the disc, for the anti-aliased edge.
    float reach = radius + 0.5 * uPixel;
    // Corners 0, 1, 2, 3: bottom-left, bottom-right, top-left, top-right, as a triangle strip.
    vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
    vec2 css = uModelScale * (point.xy + uModelTranslate) + corner * reach;
    gl_Position = vec4(uProjectionScale * css, 0.0, 1.0);
    vOffset = corner * reach;
    vRadius = radius;
    vColor = vec4(color.rgb * alpha, alpha);
}
`;

/** The point's fragment shader: a disc with an anti-aliased edge, premultiplied by alpha. */
export const POINT_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
in vec2 vOffset;
flat in float vRadius;
flat in float vPixel;
flat in vec4 vColor;
out vec4 outColor;
void main() {
    float coverage = clamp((vRadius - length(vOffset)) / vPixel + 0.5, 0.0, 1.0);
    if (coverage <= 0.0) discard;
    outColor = vColor * coverage;
}
`;
