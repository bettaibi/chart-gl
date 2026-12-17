import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { testPlugin } from '../core/plugin-host.test-helpers.js';
import { ChartGL } from './chart-gl.js';
import {
  inProduction,
  render,
  resetReactTestEnvironment,
  setUpReactTestEnvironment,
} from './chart-gl.test-helpers.js';

// The console is reached through `globalThis`: the console lint rule, which keeps the library
// itself from writing to the console, flags any direct use.

beforeEach(() => {
  setUpReactTestEnvironment();
});

afterEach(resetReactTestEnvironment);

/** A plugin that adds a button to its HTML container, as a legend's toggles do. */
function legendWithToggle() {
  return testPlugin('legend', {
    kind: 'decoration',
    install: (ctx) => {
      const toggle = ctx.htmlContainer.ownerDocument.createElement('button');
      toggle.textContent = 'Hide loss';
      ctx.htmlContainer.append(toggle);
      return {};
    },
  });
}

/** The element's ancestors up to the document, crossing shadow boundaries. */
function ancestorsOf(element: Element): Element[] {
  const ancestors: Element[] = [];
  let node: Node | null = element;
  while (node !== null) {
    const parent: Node | null = node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode;
    if (parent instanceof Element) ancestors.push(parent);
    node = parent;
  }
  return ancestors;
}

describe('the accessible name and description', () => {
  it('exposes the host as a figure named by accessibleName', () => {
    const { host } = render(<ChartGL accessibleName="Training loss" />);

    expect(host.getAttribute('role')).toBe('figure');
    expect(host.getAttribute('aria-label')).toBe('Training loss');
  });

  it('describes the host with accessibleDescription, through a hidden element the shadow root projects', () => {
    const { host } = render(
      <ChartGL accessibleName="Training loss" accessibleDescription="Loss falls from 2.3 to 0.4 over 10,000 steps." />,
    );

    const id = host.getAttribute('aria-describedby');
    expect(id).toBeTruthy();
    const description = host.ownerDocument.getElementById(id ?? '');
    expect(description?.parentElement).toBe(host);
    expect(description?.hidden).toBe(true);
    expect(description?.textContent).toBe('Loss falls from 2.3 to 0.4 over 10,000 steps.');
    // Without a slot, the shadow root would leave the description out of the rendered tree.
    expect(host.shadowRoot?.querySelector('slot')?.assignedNodes()).toContain(description);
  });

  it('gives two charts different description ids', () => {
    const first = render(<ChartGL accessibleName="Loss" accessibleDescription="First" />);
    const second = render(<ChartGL accessibleName="Accuracy" accessibleDescription="Second" />);

    expect(first.host.getAttribute('aria-describedby')).not.toBe(second.host.getAttribute('aria-describedby'));
  });

  it('follows changes to the name and description, and drops the description when it is removed', () => {
    const rendered = render(<ChartGL accessibleName="Loss" accessibleDescription="Falling" />);

    rendered.rerender(<ChartGL accessibleName="Validation loss" accessibleDescription="Flat" />);
    expect(rendered.host.getAttribute('aria-label')).toBe('Validation loss');
    expect(rendered.host.ownerDocument.getElementById(rendered.host.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Flat',
    );

    rendered.rerender(<ChartGL accessibleName="Validation loss" />);
    expect(rendered.host.hasAttribute('aria-describedby')).toBe(false);
    expect(rendered.host.childNodes).toHaveLength(0);
    expect(rendered.host.shadowRoot?.querySelector('slot')).toBeNull();
  });

  it('renders the name and description as text, never as HTML', () => {
    const markup = '<img src="x" onerror="alert(1)">';

    const { host } = render(<ChartGL accessibleName={markup} accessibleDescription={markup} />);

    expect(host.getAttribute('aria-label')).toBe(markup);
    const description = host.ownerDocument.getElementById(host.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe(markup);
    expect(description?.children).toHaveLength(0);
    expect(host.ownerDocument.querySelector('img')).toBeNull();
  });

  it('sets no aria-label for an empty name', () => {
    vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});

    const { host } = render(<ChartGL accessibleName="" />);

    expect(host.hasAttribute('aria-label')).toBe(false);
  });

  it("leaves the chart's own controls exposed to assistive technology", () => {
    const { host } = render(<ChartGL accessibleName="Training loss" plugins={[legendWithToggle()]} />);

    const toggle = host.shadowRoot?.querySelector('button');
    expect(toggle?.textContent).toBe('Hide loss');
    // An `img` or `presentation` role, or aria-hidden, anywhere above the toggle would hide it.
    for (const ancestor of ancestorsOf(toggle as Element)) {
      expect(ancestor.getAttribute('aria-hidden')).not.toBe('true');
      expect(['img', 'presentation', 'none']).not.toContain(ancestor.getAttribute('role'));
    }
  });
});

describe('development warnings', () => {
  it('warns once about a missing accessible name', () => {
    const warn = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});

    const rendered = render(<ChartGL />);
    rendered.rerender(<ChartGL padding={4} />);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toMatch(/no accessible name.*accessibleName/s);
  });

  it('warns about a blank accessible name', () => {
    const warn = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});

    render(<ChartGL accessibleName="   " />);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toMatch(/no accessible name/);
  });

  it('warns once about a host 0 pixels high', () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(0);
    const warn = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});

    const rendered = render(<ChartGL accessibleName="Loss" />);
    rendered.rerender(<ChartGL accessibleName="Loss" padding={4} />);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toMatch(/0 pixels high.*className or style/s);
  });

  it('warns once under StrictMode, not once per mount', () => {
    const warn = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});

    render(<ChartGL />, { strict: true });

    expect(warn).toHaveBeenCalledOnce();
  });

  it('stays silent for a named chart in a sized host', () => {
    const warn = vi.spyOn(globalThis.console, 'warn').mockImplementation(() => {});

    render(<ChartGL accessibleName="Loss" />);

    expect(warn).not.toHaveBeenCalled();
  });

  it('are left out of production builds', () => {
    inProduction();
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(0);
    const warn = vi.spyOn(globalThis.console, 'warn');

    render(<ChartGL />);

    expect(warn).not.toHaveBeenCalled();
  });
});
