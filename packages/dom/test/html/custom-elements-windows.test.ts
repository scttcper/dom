/**
 * Custom elements across windows: a document creates and upgrades its custom elements with its
 * own window's definition, whichever window is current and after its window was closed.
 *
 * Spec: HTML Standard §4.13 "Custom elements", DOM Standard "create an element".
 *   active custom element constructor map  https://html.spec.whatwg.org/#active-custom-element-constructor-map
 *   HTML element constructors              https://html.spec.whatwg.org/#html-element-constructors
 *   create an element                      https://dom.spec.whatwg.org/#concept-create-element
 *   upgrade an element                     https://html.spec.whatwg.org/#concept-upgrade-an-element
 *   CustomElementRegistry get / getName    https://html.spec.whatwg.org/#dom-customelementregistry-get
 *                                          https://html.spec.whatwg.org/#dom-customelementregistry-getname
 *
 * Differential against jsdom. jsdom gives every window its own HTMLElement, @ctrl/dom shares one
 * between windows (docs/deviations.md), so each class here extends window A's `HTMLElement` and is
 * used through A's document: the same scenario in both. Window B is created after A, which makes it
 * @ctrl/dom's current window (jsdom has none). `new X()` from user code after A closed differs on
 * purpose (it throws here, docs/deviations.md) and is pinned in tests/compat/test/leaks/dom.test.ts.
 */
import { describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import { createWindow } from '@ctrl/dom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const makers: Record<string, () => Win> = {
  '@ctrl/dom': () => createWindow(),
  jsdom: () => new JSDOM('<!doctype html><body></body>').window,
};

/** A logging custom element class for window `a`. */
function loggingClass(a: Win, log: string[]) {
  return class Logged extends a.HTMLElement {
    static observedAttributes = ['a'];
    constructor() {
      super();
      log.push('constructor');
    }
    connectedCallback() {
      log.push('connected');
    }
    attributeChangedCallback(name: string, oldValue: string | null, value: string | null) {
      log.push(`attributeChanged ${name} ${oldValue} ${value}`);
    }
  };
}

interface Observed {
  created: unknown[];
  upgraded: unknown[];
  get: boolean;
  getName: string | null;
}

/** Window A defines `x-doc`, B is created after it, `then` runs (closing A or not), then A's document creates and upgrades. */
function documentDriven(make: () => Win, then: (a: Win) => void): Observed {
  const a = make();
  const log: string[] = [];
  const X = loggingClass(a, log);
  a.customElements.define('x-doc', X);
  const registry = a.customElements;
  const doc = a.document;
  const b = make();
  then(a);
  const el = doc.createElement('x-doc');
  el.setAttribute('a', '1');
  doc.body.append(el);
  const created = [el instanceof X, el.localName, ...log.splice(0)];
  const host = doc.createElement('div');
  host.innerHTML = '<x-doc a=2></x-doc>';
  doc.body.append(host);
  const upgraded = [host.firstChild instanceof X, host.firstChild.localName, ...log.splice(0)];
  const observed = { created, upgraded, get: registry.get('x-doc') === X, getName: registry.getName(X) };
  b.close();
  a.close();
  return observed;
}

const expected: Observed = {
  created: [true, 'x-doc', 'constructor', 'attributeChanged a null 1', 'connected'],
  upgraded: [true, 'x-doc', 'constructor', 'attributeChanged a null 2', 'connected'],
  get: true,
  getName: 'x-doc',
};

describe('active custom element constructor map — https://html.spec.whatwg.org/#active-custom-element-constructor-map (differential: jsdom)', () => {
  test.each([
    ['open, not current', (_a: Win) => {}],
    // jsdom's close() empties the body; both keep the document usable.
    ['closed', (a: Win) => a.close()],
  ])(
    "create an element and upgrade an element through window A's document (A %s) construct A's definition and run constructor, attributeChangedCallback, connectedCallback in order",
    (_, then) => {
      const ours = documentDriven(makers['@ctrl/dom'], then);
      expect(ours).toEqual(documentDriven(makers.jsdom, then));
      expect(ours).toEqual(expected);
    },
  );

  test("HTML element constructors step 3: a class defined as x-a in A and x-b in B constructs A's x-a for A's document while B is current", () => {
    const observe = (make: () => Win) => {
      const a = make();
      const b = make();
      class X extends a.HTMLElement {}
      a.customElements.define('x-a', X);
      b.customElements.define('x-b', X);
      const el = a.document.createElement('x-a');
      const observed = [el instanceof X, el.localName, el.ownerDocument === a.document];
      b.close();
      a.close();
      return observed;
    };
    const ours = observe(makers['@ctrl/dom']);
    expect(ours).toEqual(observe(makers.jsdom));
    expect(ours).toEqual([true, 'x-a', true]);
  });
});
