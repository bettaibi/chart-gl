// expect: no-restricted-syntax
// message: Raw HTML sink
export function appendGlyph(element: Element, markup: string): void {
  element.insertAdjacentHTML('beforeend', markup);
}
