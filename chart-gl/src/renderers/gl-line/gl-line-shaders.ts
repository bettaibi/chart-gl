// time-chart's line shaders (`plugins/lineChart.ts`), kept (Architecture §7). Changes from it:
// - the transform is three plain uniforms instead of a uniform block, so the renderer binds no
//   uniform-buffer slot that another plugin sharing the chart's context could also use;
// - the colour is premultiplied by alpha on the CPU, and the renderer blends with
//   `ONE, ONE_MINUS_SRC_ALPHA`, as the canvas's premultiplied-alpha default expects;
// - a segment between two points at the same screen position gets a fixed direction instead of
//   normalising a zero vector, which gave NaN vertices.
//
// Points live in RG32F textures, x (relative to the store's origin) in R and y in G, one texel per
// point, read with `texelFetch` from the vertex ID: there are no vertex attributes. The segment
// layout is shared with gl-area (renderers/point-segments).
import { SEGMENT_WIDTH } from '../point-segments/point-segments.js';

/** `uLineType` values of the thick-line program. */
export const THICK_LINE_TYPE = { line: 0, step: 1 } as const;

const VERTEX_HEADER = `#version 300 es
uniform highp sampler2D uDataPoints;
// CSS pixels per data unit, on x and y.
uniform vec2 uModelScale;
// Added to a point before scaling: moves the plot area's centre to 0.
uniform vec2 uModelTranslate;
// Clip-space units per CSS pixel: 2 / plot-area size.
uniform vec2 uProjectionScale;

const int TEX_WIDTH = ${SEGMENT_WIDTH};

vec2 dataPoint(int index) {
    return texelFetch(uDataPoints, ivec2(index % TEX_WIDTH, index / TEX_WIDTH), 0).xy;
}
`;

/**
 * The thick-line program: **line** (a polyline built from one quad per interval, the triangle
 * strip filling the joints) and **step**. Four vertices per interval: vertex `4i + 2d + s` is the
 * side `s` of interval `i`'s end `d`.
 */
export const THICK_LINE_VERTEX_SOURCE = `${VERTEX_HEADER}
uniform int uLineType;
uniform float uStepLocation;
// Half the line width, in CSS pixels.
uniform float uLineWidth;

void main() {
    int side = gl_VertexID & 1;
    int di = (gl_VertexID >> 1) & 1;
    int index = gl_VertexID >> 2;

    vec2 dp[2] = vec2[2](dataPoint(index), dataPoint(index + 1));

    vec2 base;
    vec2 off;
    if (uLineType == ${THICK_LINE_TYPE.line}) {
        base = dp[di];
        vec2 dir = uModelScale * (dp[1] - dp[0]);
        float len = length(dir);
        dir = len > 0.0 ? dir / len : vec2(1.0, 0.0);
        off = vec2(-dir.y, dir.x) * uLineWidth;
    } else {
        base = vec2(dp[0].x * (1.0 - uStepLocation) + dp[1].x * uStepLocation, dp[di].y);
        float up = sign(dp[0].y - dp[1].y);
        off = vec2(uLineWidth * up, uLineWidth);
    }

    if (side == 1)
        off = -off;
    vec2 cssPos = uModelScale * (base + uModelTranslate);
    gl_Position = vec4(uProjectionScale * (cssPos + off), 0.0, 1.0);
}
`;

/** The native program: one vertex per point, for `LINE_STRIP` and `POINTS`. */
export const NATIVE_VERTEX_SOURCE = `${VERTEX_HEADER}
uniform float uPointSize;

void main() {
    vec2 cssPos = uModelScale * (dataPoint(gl_VertexID) + uModelTranslate);
    gl_Position = vec4(uProjectionScale * cssPos, 0.0, 1.0);
    gl_PointSize = uPointSize;
}
`;

/** Both programs' fragment shader: a flat colour, premultiplied by alpha. */
export const LINE_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
    outColor = uColor;
}
`;
