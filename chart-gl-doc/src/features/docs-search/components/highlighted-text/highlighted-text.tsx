interface HighlightedTextProps {
  text: string;
  /** Lower-cased words to mark wherever they appear in the text, case ignored. */
  terms: string[];
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Text with every occurrence of the search words wrapped in <mark>, rendered as React text. */
export function HighlightedText({ text, terms }: HighlightedTextProps) {
  if (terms.length === 0) return text;
  // Longest first, so a word that contains another is marked whole.
  const pattern = new RegExp(
    `(${[...terms].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})`,
    'gi',
  );
  // split() with a capturing group puts the matches at the odd indices.
  const parts = text.split(pattern);

  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark key={index} className="rounded-sm bg-primary/20 text-inherit">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}
