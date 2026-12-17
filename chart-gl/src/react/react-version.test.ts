import { version as reactVersion } from 'react';
import { version as reactDomVersion } from 'react-dom';
import { describe, expect, it } from 'vitest';

declare const process: { readonly env: { readonly EXPECTED_REACT_MAJOR?: string } };

// Each test project declares the React major it runs ChartGL's tests against (vite.config.ts).
// This guards the React 18 aliases: if they stopped applying, the react-18 project would silently
// test React 19 again.
describe('the React version under test', () => {
  it("is the project's declared major, for react and react-dom alike", () => {
    const expected = process.env.EXPECTED_REACT_MAJOR;

    expect(expected).toMatch(/^\d+$/);
    expect(reactVersion.split('.')[0]).toBe(expected);
    expect(reactDomVersion.split('.')[0]).toBe(expected);
  });
});
