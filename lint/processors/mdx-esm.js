// Lets ESLint check MDX pages, so the docs' import rules (Architecture §7, §13) and the ban on
// dangerouslySetInnerHTML (team security baseline) cover pages as well as components.
//
// MDX ESM blocks start with `import` or `export` at the start of a line and run to the next
// blank line; they are passed through unchanged. A body line that sets dangerouslySetInnerHTML
// becomes a JSX element carrying that attribute, so the same rule reports it on the same line.
// Every other line, including fenced code samples and inline code, is blanked so reported line
// numbers match the page.

const FENCE = /^\s*(`{3,}|~{3,})/;
const ESM_START = /^(import|export)\b/;
const INLINE_CODE = /(`+)[^`]*?\1/g;
const SETS_RAW_HTML = /\bdangerouslySetInnerHTML\s*[=:]/;
const RAW_HTML_MARKER = '<mdx-body dangerouslySetInnerHTML />;';

const extractLintableLines = (text) => {
  let openFence = null;
  let isInEsm = false;

  return text.split(/\r?\n/).map((line) => {
    if (openFence) {
      if (line.trim().startsWith(openFence)) openFence = null;
      return '';
    }
    if (!isInEsm) {
      const fence = FENCE.exec(line);
      if (fence) {
        openFence = fence[1];
        return '';
      }
      isInEsm = ESM_START.test(line);
    }
    if (isInEsm && line.trim() === '') isInEsm = false;
    if (isInEsm) return line;
    return SETS_RAW_HTML.test(line.replace(INLINE_CODE, '')) ? RAW_HTML_MARKER : '';
  });
};

export const mdxEsm = {
  meta: { name: 'mdx-esm' },
  // The block's extension keeps it out of the TypeScript and naming rules for code files.
  preprocess: (text) => [{ text: extractLintableLines(text).join('\n'), filename: 'esm.mdxesm' }],
  postprocess: (messages) => messages.flat(),
  supportsAutofix: false,
};
