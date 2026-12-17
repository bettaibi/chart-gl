// The area renderer's shaders (FEAT-017). New code: time-chart has no area renderer.
//
// Points live in the texture segments shared with gl-line (renderers/point-segments), one texel per
// point: x (relative to the store's origin) in R, the upper value in G and the lower value in B,
// read with `texelFetch` from the vertex ID, so there are no vertex attributes. An area with a
// constant-zero baseline uploads RG32F textures, whose B reads as 0.
//
// Geometry: one triangle strip with four vertices per interval between consecutive points i and
// i + 1, written P (upper) and B (lower): P_i, B_i, then two vertices M and N. Where the upper and
// lower lines don't cross within the interval, M = P_{i+1} and N = B_i, so the strip's triangles
// are (P_i, B_i, P_{i+1}) and (B_i, P_{i+1}, B_{i+1}), the trapezoid, plus two degenerate ones.
// Where they cross at C, M = N = C, giving (P_i, B_i, C) and (C, P_{i+1}, B_{i+1}): the two
// triangles either side of the crossing, which never overlap. A plain two-vertices-per-point strip
// would draw a bow-tie there, overlapping itself and blending twice.
import { SEGMENT_WIDTH } from '../point-segments/point-segments.js';

/** The area's vertex shader. Vertex `4i + c` is corner `c` of interval `i`. */
export const AREA_VERTEX_SOURCE = `#version 300 es
uniform highp sampler2D uDataPoints;
// CSS pixels per data unit, on x and y.
uniform vec2 uModelScale;
// Added to a point before scaling: moves the plot area's centre to 0.
uniform vec2 uModelTranslate;
// Clip-space units per CSS pixel: 2 / plot-area size.
uniform vec2 uProjectionScale;

const int TEX_WIDTH = ${SEGMENT_WIDTH};

// x, upper, lower.
vec3 dataPoint(int index) {
    return texelFetch(uDataPoints, ivec2(index % TEX_WIDTH, index / TEX_WIDTH), 0).xyz;
}

void main() {
    int corner = gl_VertexID & 3;
    int index = gl_VertexID >> 2;
    vec3 p0 = dataPoint(index);
    vec3 p1 = dataPoint(index + 1);

    vec2 position;
    if (corner == 0) {
        position = p0.xy;
    } else if (corner == 1) {
        position = p0.xz;
    } else {
        // Signs compared rather than multiplied, so tiny differences can't underflow to 0.
        float d0 = p0.y - p0.z;
        float d1 = p1.y - p1.z;
        if ((d0 > 0.0 && d1 < 0.0) || (d0 < 0.0 && d1 > 0.0)) {
            // Where the lines cross. The fraction is the same in data and screen space: the
            // transform is affine on each axis.
            float t = d0 / (d0 - d1);
            position = vec2(mix(p0.x, p1.x, t), mix(p0.y, p1.y, t));
        } else {
            position = corner == 2 ? p1.xy : p0.xz;
        }
    }

    vec2 cssPos = uModelScale * (position + uModelTranslate);
    gl_Position = vec4(uProjectionScale * cssPos, 0.0, 1.0);
}
`;

/** The area's fragment shader: a flat colour, premultiplied by alpha. */
export const AREA_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
    outColor = uColor;
}
`;
