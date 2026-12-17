// Where each series' bars sit within a category's band (FR 4, FR 5, FR 9). Category i's band is
// [i - 0.5, i + 0.5] on the index axis. Its group of bars is centred in it, `1 - categoryPadding`
// wide, and split into one slot per visible series, in series order, with `barPadding` of a slot
// between neighbouring bars. Derived from the visible-series count, so hiding a series regroups the
// rest through the draw's uniforms alone, with no upload.

/** The bars' layout for one frame. */
export interface GroupLayout {
  /** Half the group's width: the pointer is in a category's group when within it of the index. */
  readonly halfGroup: number;
  /** The left edge of slot `slot`'s bar, relative to the category's index. */
  start(slot: number): number;
  /** The right edge of slot `slot`'s bar, relative to the category's index. */
  end(slot: number): number;
}

/**
 * The layout of `slots` bars per category.
 *
 * With `n` slots in a group `g` wide, each gap is `barPadding · g / n` and each bar
 * `(g − (n − 1) · gap) / n`, so the bars and the gaps between them fill the group exactly, and one
 * bar fills it whole.
 */
export function groupLayout(categoryPadding: number, barPadding: number, slots: number): GroupLayout {
  const group = 1 - categoryPadding;
  const count = Math.max(slots, 1);
  const gap = count > 1 ? (barPadding * group) / count : 0;
  const bar = (group - (count - 1) * gap) / count;
  const left = -group / 2;
  return {
    halfGroup: group / 2,
    start: (slot) => left + slot * (bar + gap),
    end: (slot) => left + slot * (bar + gap) + bar,
  };
}
