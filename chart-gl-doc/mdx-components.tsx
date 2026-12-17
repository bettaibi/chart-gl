import { useMDXComponents as getThemeComponents } from 'nextra-theme-docs';

import type { MDXComponents } from 'nextra/mdx-components';

const themeComponents = getThemeComponents();

// Nextra looks this function up by name: it supplies the components MDX pages render with.
export function useMDXComponents(components?: MDXComponents) {
  return { ...themeComponents, ...components };
}
