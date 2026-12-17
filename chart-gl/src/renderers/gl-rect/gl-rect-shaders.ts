// The rectangle renderer's shaders (FEAT-019). New code: time-chart has no rect renderer.
//
// Rectangles live in the texture segments shared with gl-line and gl-area
// (renderers/point-segments), one texel per rectangle: x (relative to the store's origin) in R, the
// upper value in G, the lower value in B and the width in A. A store without a lower or width
// column uploads RG32F textures, whose B reads as 0 and A as 1, so those default to a 0 baseline
// and a width of one x unit at no memory cost.
//
// Geometry: instanced. Each instance is one rectangle, drawn as a four-vertex triangle strip whose
// corners come from `gl_VertexID`, and the instance reads its texel at `uFirst + gl_InstanceID`.
// The draw-call count is one per texture segment, however many rectangles there are (Architecture
// §12). The rectangle spans x from `x + width * uXEdges.x` to `x + width * uXEdges.y`, and y from
// the lower to the upper value. It is widened about its centre to at least `uMinWidth` CSS pixels,
// so bars narrower than a device pixel, as when a million of them are in view, still rasterize
// instead of vanishing between pixel centres. Its height is never widened: a zero-height bar draws
// nothing.
import { SEGMENT_WIDTH } from '../point-segments/point-segments.js';

/** The rectangle's vertex shader. Vertex `c` of instance `i` is corner `c` of rectangle `uFirst + i`. */
export const RECT_VERTEX_SOURCE = `#version 300 es
uniform highp sampler2D uDataPoints;
// CSS pixels per data unit, on x and y.
uniform vec2 uModelScale;
// Added to a point before scaling: moves the plot area's centre to 0.
uniform vec2 uModelTranslate;
// Clip-space units per CSS pixel: 2 / plot-area size.
uniform vec2 uProjectionScale;
// The segment-local position of instance 0.
uniform int uFirst;
// The left and right edges, as multiples of the rectangle's width added to its x.
uniform vec2 uXEdges;
// The narrowest a rectangle is drawn, in CSS pixels.
uniform float uMinWidth;

const int TEX_WIDTH = ${SEGMENT_WIDTH};

void main() {
    int index = uFirst + gl_InstanceID;
    // x, upper, lower, width.
    vec4 rect = texelFetch(uDataPoints, ivec2(index % TEX_WIDTH, index / TEX_WIDTH), 0);

    float left = uModelScale.x * (rect.x + rect.w * uXEdges.x + uModelTranslate.x);
    float right = uModelScale.x * (rect.x + rect.w * uXEdges.y + uModelTranslate.x);
    float lo = min(left, right);
    float hi = max(left, right);
    float grow = max(0.0, uMinWidth - (hi - lo)) * 0.5;

    // Corners 0, 1, 2, 3: bottom-left, bottom-right, top-left, top-right, as a triangle strip.
    float cssX = (gl_VertexID & 1) == 0 ? lo - grow : hi + grow;
    float y = (gl_VertexID & 2) == 0 ? rect.z : rect.y;
    float cssY = uModelScale.y * (y + uModelTranslate.y);
    gl_Position = vec4(uProjectionScale * vec2(cssX, cssY), 0.0, 1.0);
}
`;

/** The rectangle's fragment shader: a flat colour, premultiplied by alpha. */
export const RECT_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
    outColor = uColor;
}
`;
