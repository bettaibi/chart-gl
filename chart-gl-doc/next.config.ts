import nextra from 'nextra';

import type { NextConfig } from 'next';

const withNextra = nextra({
  // Pagefind search needs `'wasm-unsafe-eval'` in script-src, which the team CSP does not allow.
  // The site searches its own static index instead (scripts/build-search-index.js, src/features/docs-search).
  search: false,
});

const nextConfig: NextConfig = {
  // Static export (AD-012), served by Vercel as plain static files with the headers in vercel.json.
  output: 'export',
  images: { unoptimized: true },
  trailingSlash: true,
  // Production docs build: no browser source maps, no console output (Architecture §11).
  productionBrowserSourceMaps: false,
  compiler: { removeConsole: true },
  // Don't write AGENTS.md agent instructions into the project during dev.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default withNextra(nextConfig);
