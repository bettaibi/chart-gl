// expect: no-restricted-syntax
// message: dangerouslySetInnerHTML is not allowed
export function RawHtml({ markup }: { markup: string }) {
  return <div dangerouslySetInnerHTML={{ __html: markup }} />;
}
