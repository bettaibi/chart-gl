// expect: boundaries/dependencies
// message: core/ may import only core/, data/ and gl/
import { setLabel } from '../renderers/gl-line.js';

export const RENDERER = setLabel;
