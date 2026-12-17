import { describe, expect, it } from 'vitest';

import { premultiply } from './clear-color.js';

describe('premultiply', () => {
  it('multiplies the colour channels by alpha, as a premultiplied-alpha context expects', () => {
    expect(premultiply([1, 0.5, 0, 0.5])).toEqual([0.5, 0.25, 0, 0.5]);
  });
});
