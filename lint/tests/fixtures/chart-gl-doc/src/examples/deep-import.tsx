// expect: no-restricted-imports
// message: Import the package by name only
import { ChartGL } from 'chart-gl/src/index';

export function DeepImport() {
  return <ChartGL />;
}
