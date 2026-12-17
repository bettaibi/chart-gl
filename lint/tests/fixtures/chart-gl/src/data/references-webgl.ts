// expect: no-restricted-globals
export const IS_WEBGL2 = typeof WebGL2RenderingContext !== 'undefined';
