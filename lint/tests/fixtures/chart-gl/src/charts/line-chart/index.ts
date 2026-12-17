// expect: none
import type { PluginContext } from '../../core/plugin-api.js';
import { sum } from '../../data/column-store.js';

export const lineChart = (context: PluginContext): string => `${context.name}:${sum(new Float64Array(1))}`;
