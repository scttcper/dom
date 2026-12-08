/**
 * @ctrl/dom/jest-dom's toHaveStyle reads each expected property straight from the cascade
 * (src/matchers/style.ts `isSubsetImpl`) instead of through a computed style declaration, so it
 * maps the spelling the expectation uses to a property name itself. Every spelling a
 * CSSStyleDeclaration accepts has to answer as stock @testing-library/jest-dom@8.0.0 does on the
 * same element, which looks the name up on `getComputedStyle(element)`.
 *
 * Upstream: https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js
 * Specs:
 *   CSSOM §6.6.1 camel-cased, webkit-cased and dashed attributes — https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-camel-cased-attribute
 *   CSSOM IDL attribute to CSS property — https://drafts.csswg.org/cssom/#idl-attribute-to-css-property
 *   CSSOM getPropertyValue (ASCII lowercases the name) — https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-getpropertyvalue
 *   Compat: -webkit- property aliases — https://compat.spec.whatwg.org/#css-simple-aliases
 *
 * @vitest-environment ctrl-dom
 */
import { describe, expect, test } from 'vitest';
import * as stock from '@testing-library/jest-dom/matchers';
import * as ours from '../../src/jest-dom/matchers.ts';

const describeCtrlDom = process.env.JEST_DOM_IMPL === 'stock' ? describe.skip : describe;

declare const document: any;

const ctx = {
  isNot: false,
  utils: { matcherHint: () => '', diff: () => '', printReceived: String, RECEIVED_COLOR: String },
} as any;

const STYLE =
  'background-color: blue; margin-top: 4px; float: left; transform: rotate(1deg); --Custom-Name: 1; z-index: 3';

/** [the expectation, whether it holds for STYLE]. */
const CASES: Array<[css: Record<string, unknown>, pass: boolean]> = [
  // camel-cased attribute
  [{ backgroundColor: 'blue' }, true],
  [{ marginTop: '4px' }, true],
  [{ marginTop: '5px' }, false],
  [{ zIndex: 3 }, true],
  // dashed attribute, as written and in another case (getPropertyValue lowercases)
  [{ 'background-color': 'blue' }, true],
  [{ 'margin-top': '4px' }, true],
  [{ 'MARGIN-TOP': '4px' }, true],
  [{ 'MARGIN-TOP': '5px' }, false],
  // `float`: the cssFloat attribute and the dashed attribute
  [{ cssFloat: 'left' }, true],
  [{ float: 'left' }, true],
  [{ float: 'right' }, false],
  // webkit-cased attribute (lowercase first) and its camel-cased spelling, for a legacy alias
  [{ webkitTransform: 'rotate(1deg)' }, true],
  [{ WebkitTransform: 'rotate(1deg)' }, true],
  [{ webkitTransform: 'rotate(2deg)' }, false],
  [{ '-webkit-transform': 'rotate(1deg)' }, true],
  // custom properties are case-sensitive
  [{ '--Custom-Name': '1' }, true],
  [{ '--custom-name': '1' }, false],
  // not a property
  [{ notAProperty: '1' }, false],
  [{ webkitNotAProperty: '1' }, false],
  // several at once: all must hold
  [{ backgroundColor: 'blue', webkitTransform: 'rotate(1deg)', cssFloat: 'left' }, true],
  [{ backgroundColor: 'blue', webkitTransform: 'rotate(1deg)', cssFloat: 'right' }, false],
];

describeCtrlDom('toHaveStyle — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js', () => {
  test.each(CASES)('%j answers as stock jest-dom does on the same element (%s)', (css, pass) => {
    document.body.innerHTML = `<div style="${STYLE}"></div>`;
    const el = document.body.firstChild;
    const theirs = (stock.toHaveStyle as any).call(ctx, el, css).pass;
    expect({ ours: (ours.toHaveStyle as any).call(ctx, el, css).pass, stock: theirs }).toEqual({
      ours: pass,
      stock: pass,
    });
  });

  test('a style from a rule, not the style attribute, is found under every spelling too', () => {
    document.head.innerHTML = `<style>.spun { -webkit-transform: rotate(3deg); float: right }</style>`;
    document.body.innerHTML = `<div class="spun"></div>`;
    const el = document.body.firstChild;
    try {
      for (const css of [
        { transform: 'rotate(3deg)' },
        { webkitTransform: 'rotate(3deg)' },
        { WebkitTransform: 'rotate(3deg)' },
        { cssFloat: 'right' },
      ]) {
        expect([JSON.stringify(css), (ours.toHaveStyle as any).call(ctx, el, css).pass]).toEqual([
          JSON.stringify(css),
          (stock.toHaveStyle as any).call(ctx, el, css).pass,
        ]);
        expect((ours.toHaveStyle as any).call(ctx, el, css).pass).toBe(true);
      }
    } finally {
      document.head.innerHTML = '';
    }
  });
});
