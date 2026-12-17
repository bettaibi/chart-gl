// expect: @typescript-eslint/no-restricted-types
// message: data/ and transforms/ must not use DOM or WebGL APIs
export type UploadTarget = WebGL2RenderingContext;
