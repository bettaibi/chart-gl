import { Head } from 'nextra/components';
import { getPageMap } from 'nextra/page-map';
import { Footer, Layout, Navbar } from 'nextra-theme-docs';
import 'nextra-theme-docs/style.css';

import { DocsSearch } from '@/features/docs-search';

import './globals.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'chart-gl', template: '%s – chart-gl' },
  description: 'chart-gl: GPU-rendered React charts, one ChartGL component extended by plugins.',
};

interface RootLayoutProps {
  children: ReactNode;
}

export default async function RootLayout({ children }: RootLayoutProps) {
  const pageMap = await getPageMap();

  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <Head />
      <body>
        <Layout
          navbar={<Navbar logo={<strong>chart-gl</strong>} />}
          footer={<Footer>MIT licensed.</Footer>}
          pageMap={pageMap}
          // Our own search over a static index: Nextra's Pagefind search can't run under the team CSP.
          search={<DocsSearch />}
          editLink={null}
          feedback={{ content: null }}
          sidebar={{ defaultMenuCollapseLevel: 1 }}
        >
          {children}
        </Layout>
      </body>
    </html>
  );
}
