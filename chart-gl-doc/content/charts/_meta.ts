import type { MetaRecord } from 'nextra';

// Chart-type pages, one per chart-type plugin, in the order the navigation lists them.
const meta: MetaRecord = {
  index: 'Overview',
  'line-chart': 'Line chart',
  'area-chart': 'Area chart',
  'stacked-area-chart': 'Stacked area chart',
  'bar-chart': 'Bar chart',
  'stacked-bar-chart': 'Stacked bar chart',
  histogram: 'Histogram',
  'accuracy-curve': 'Accuracy curve',
  'tsne-plot': 't-SNE plot',
  'design-space-chart': 'Design-space chart',
  'pca-visualization': 'PCA visualization',
  'attention-heatmap': 'Attention heatmap',
  'pie-chart': 'Pie chart',
  'radar-chart': 'Radar chart',
  'nucleotide-logo-chart': 'Nucleotide logo chart',
};

export default meta;
