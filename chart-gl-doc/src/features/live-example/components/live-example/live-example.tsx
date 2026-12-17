import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { compileMdx } from 'nextra/compile';
import { evaluate } from 'nextra/evaluate';

import { EXAMPLES } from '@/examples/example-registry';

import { useMDXComponents as getMdxComponents } from '../../../../../mdx-components';

import type { ExampleName } from '@/examples/example-registry';

const EXAMPLES_DIR = join(process.cwd(), 'src', 'examples');

interface LiveExampleProps {
  /** The example's file name in src/examples/, without `.tsx`. */
  name: ExampleName;
  /**
   * Other files in src/examples/ that the example imports, with their extensions, such as
   * `benchmark-scenarios.ts`. Each is shown after the example's own source, so a multi-file example
   * still shows all the code that runs.
   */
  files?: readonly string[];
}

const toCodeBlock = (fileName: string, source: string) => {
  // The fence must be longer than any backtick run inside the source.
  const longestBacktickRun = Math.max(0, ...(source.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1));
  const language = fileName.endsWith('.tsx') ? 'tsx' : 'ts';
  return `${fence}${language} filename="${fileName}"\n${source.replace(/\r?\n$/, '')}\n${fence}\n`;
};

/** Reads and highlights one file of src/examples/ at build time. */
async function renderSource(fileName: string) {
  // Only plain file names: a page can't make the harness read outside src/examples/.
  if (!/^[\w-]+\.tsx?$/.test(fileName)) throw new Error(`LiveExample: "${fileName}" isn't a file name in src/examples/`);
  const source = await readFile(join(EXAMPLES_DIR, fileName), 'utf8');
  const compiledSource = await compileMdx(toCodeBlock(fileName, source), { defaultShowCopyCode: true });
  // Evaluated here, on the server at build time: the browser never runs `new Function` (CSP).
  const { default: SourceCode } = evaluate(compiledSource, getMdxComponents());
  return SourceCode;
}

/**
 * Renders a live example and, below it, the source of the file that renders it, then of any local
 * files it imports that the page lists in `files`. There is one
 * copy of the code, so the code shown is the code running (Architecture §13). The source is read
 * and highlighted at build time; the browser only receives static markup and the example itself.
 */
export async function LiveExample({ name, files = [] }: LiveExampleProps) {
  const Example = EXAMPLES[name];
  const sources = await Promise.all([`${name}.tsx`, ...files].map(renderSource));

  return (
    <figure className="my-6">
      <div className="flex min-h-24 items-center justify-center rounded-md border border-gray-200 p-6 dark:border-gray-800">
        <Example />
      </div>
      {sources.map((SourceCode, index) => (
        <SourceCode key={index} />
      ))}
    </figure>
  );
}
