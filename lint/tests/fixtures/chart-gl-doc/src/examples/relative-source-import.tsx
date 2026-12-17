// expect: no-restricted-imports
// message: Import the package by name only
import { ChartGL } from '../../../chart-gl/src/index.js';

export function RelativeSourceImport() {
  return <ChartGL />;
}
