// expect: boundaries/dependencies
// message: plugins/<name>/ may import only its own folder, core/plugin-api and data/
import { VIEWPORT_NAME } from '../../core/viewport.js';

export const chartPan = (): string => VIEWPORT_NAME;
