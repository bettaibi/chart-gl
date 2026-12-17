// Measures tick-label widths without touching the chart's DOM: a detached canvas's `measureText`
// lays nothing out, so thinning an index axis costs no reflow, and labels that end up hidden are
// never created as nodes (FEAT-011 §13).

/** Average glyph width as a fraction of the font size, used where no canvas can measure. */
const AVERAGE_GLYPH_WIDTH = 0.6;
/** Widths kept per font before the cache starts over, so a long-lived chart's memory stays bounded. */
const CACHE_LIMIT = 10_000;

/** Measures the width of text in one font at a time. */
export interface TextWidthMeasurer {
  /** Sets the font later measurements use. Clears the cache when it changes. */
  setFont(fontSize: number, fontFamily: string): void;
  /** The width of `text` in CSS pixels, in the current font. */
  width(text: string): number;
}

/**
 * A measurer backed by a detached 2D canvas from `document`, created on first use. Where no canvas
 * context is available, widths are estimated from the character count.
 */
export function createTextWidthMeasurer(document: Document): TextWidthMeasurer {
  let context: CanvasRenderingContext2D | null | undefined;
  let fontSize = 12;
  let font = '';
  const cache = new Map<string, number>();

  const getContext = (): CanvasRenderingContext2D | null => {
    if (context !== undefined) return context;
    try {
      context = document.createElement('canvas').getContext('2d');
    } catch {
      context = null;
    }
    return context;
  };

  return {
    setFont(size, family) {
      const next = `${size}px ${family.trim() === '' ? 'sans-serif' : family}`;
      if (next === font) return;
      fontSize = size;
      font = next;
      cache.clear();
      const canvas = getContext();
      if (canvas === null) return;
      canvas.font = next;
      // A family the canvas can't parse leaves its previous font: fall back to the generic one.
      if (canvas.font === '' || !canvas.font.includes(`${size}px`)) canvas.font = `${size}px sans-serif`;
    },

    width(text) {
      const cached = cache.get(text);
      if (cached !== undefined) return cached;
      const canvas = getContext();
      const measured = canvas === null ? text.length * fontSize * AVERAGE_GLYPH_WIDTH : canvas.measureText(text).width;
      if (cache.size >= CACHE_LIMIT) cache.clear();
      cache.set(text, measured);
      return measured;
    },
  };
}
