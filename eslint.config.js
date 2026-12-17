import { createConfig } from './lint/config.js';

export default createConfig({
  // Deliberate violations used by lint/tests to prove each rule fails.
  ignores: ['lint/tests/fixtures/'],
});
