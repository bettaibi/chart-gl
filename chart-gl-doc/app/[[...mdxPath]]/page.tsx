import { generateStaticParamsFor, importPage } from 'nextra/pages';

import { useMDXComponents as getMdxComponents } from '../../mdx-components';

import type { Metadata } from 'next';

interface PageProps {
  params: Promise<{ mdxPath?: string[] }>;
}

export const generateStaticParams = generateStaticParamsFor('mdxPath');

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { mdxPath } = await params;
  const { metadata } = await importPage(mdxPath);
  return metadata;
}

const Wrapper = getMdxComponents().wrapper;

export default async function Page({ params }: PageProps) {
  const { mdxPath } = await params;
  const { default: MdxContent, toc, metadata, sourceCode } = await importPage(mdxPath);

  return (
    <Wrapper toc={toc} metadata={metadata} sourceCode={sourceCode}>
      <MdxContent params={{ mdxPath }} />
    </Wrapper>
  );
}
