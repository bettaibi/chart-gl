// expect: no-restricted-syntax
// message: Raw HTML sink
export function setLabel(element: HTMLElement, label: string): void {
  element.innerHTML = label;
}
