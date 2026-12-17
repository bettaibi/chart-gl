import { describe, expect, it } from 'vitest';

import { ChartGLError } from './chart-gl-error.js';

describe('ChartGLError', () => {
  it('is an Error carrying a string code', () => {
    const error = new ChartGLError('INVALID_DATA', 'columns store: column "y" is missing.');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ChartGLError);
    expect(error.name).toBe('ChartGLError');
    expect(error.code).toBe('INVALID_DATA');
    expect(error.message).toBe('columns store: column "y" is missing.');
    expect(String(error)).toBe('ChartGLError: columns store: column "y" is missing.');
    expect(error.stack?.split('\n')[0]).toBe('ChartGLError: columns store: column "y" is missing.');
  });

  it('keeps the cause it is given', () => {
    const cause = new RangeError('underlying');

    expect(new ChartGLError('INVALID_DATA', 'wrapped', { cause }).cause).toBe(cause);
  });
});
