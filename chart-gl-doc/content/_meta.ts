import type { MetaRecord } from 'nextra';

// Top-level sections of the docs (Architecture §13). The home page is reached from the logo.
const meta: MetaRecord = {
  index: { display: 'hidden' },
  'getting-started': 'Getting started',
  concepts: 'Concepts',
  charts: 'Charts',
  plugins: 'Plugins',
  guides: 'Guides',
  // The performance page (FEAT-016): measures frame times with millions of points.
  benchmark: 'Benchmark',
  api: 'API reference',
  // Build checks (FEAT-009): exported, never shown in the navigation.
  checks: { display: 'hidden' },
};

export default meta;
