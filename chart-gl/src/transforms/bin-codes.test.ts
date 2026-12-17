import { describe, expect, it } from 'vitest';

import { BinCodes } from './bin-codes.js';

const drain = (codes: BinCodes) => {
  const values: number[] = [];
  while (codes.length > 0) values.push(codes.shift());
  return values;
};

describe('BinCodes', () => {
  it('keeps codes in order through growth at both ends', () => {
    const codes = new BinCodes(10);
    const expected: number[] = [];

    for (let index = 0; index < 100; index++) {
      codes.push(index % 10);
      expected.push(index % 10);
      codes.unshift((index * 3) % 10);
      expected.unshift((index * 3) % 10);
    }

    expect(codes.length).toBe(200);
    expect(drain(codes)).toEqual(expected);
  });

  it('removes from either end of a wrapped window', () => {
    const codes = new BinCodes(10, 16);
    for (let index = 0; index < 12; index++) codes.push(index % 10);
    for (let index = 0; index < 10; index++) codes.shift();
    for (let index = 0; index < 8; index++) codes.push(index);

    expect(codes.pop()).toBe(7);
    expect(codes.shift()).toBe(0);
    expect(drain(codes)).toEqual([1, 0, 1, 2, 3, 4, 5, 6]);
  });

  it('reserves the largest code of the smallest fitting type for values outside the domain', () => {
    expect(new BinCodes(254).outside).toBe(0xff);
    expect(new BinCodes(255).outside).toBe(0xffff);
    expect(new BinCodes(70_000).outside).toBe(0xffffffff);

    const codes = new BinCodes(300);
    codes.push(codes.encode(299));
    codes.push(codes.encode(-1));

    expect(drain(codes)).toEqual([299, 0xffff]);
  });
});
