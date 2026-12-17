// expect: none
import type { PluginContext } from '../../core/plugin-api.js';

export const chartZoom = (context: PluginContext): string => context.name;
