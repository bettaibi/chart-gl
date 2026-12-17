// expect: no-restricted-syntax
// message: Raw HTML sink
interface Selection {
  html(value: string): Selection;
}

export const renderLabel = (selection: Selection, label: string): Selection => selection.html(label);
