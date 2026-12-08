/**
 * @ctrl/dom/jest-dom's toHaveStyle remembers the normalized expectation of a style object or
 * CSS string (src/matchers/style.ts `normalizedByKey`, `normalizedByString`). Repeated calls must answer as the first does and as stock
 * @testing-library/jest-dom@8.0.0 does, including sequences whose read-back depends on order (a
 * shorthand then an invalid longhand reads back the shorthand's value).
 *
 * Upstream: https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js
 * Specs: CSSOM setting a property — https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-setproperty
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

const CASES: Record<string, unknown>[] = [
  { display: 'none' },
  { display: 'block' },
  { margin: '1px', marginTop: 'bogus' },
  // Kebab-case: an expected "" does not match through getPropertyValue(camelCase) here.
  { margin: '1px', 'margin-top': 'bogus' },
  // The same entries in the other order read back differently (the key keeps the order).
  { 'margin-top': 'bogus', margin: '1px' },
  { 'margin-top': 'bogus' },
  { marginTop: 'bogus' },
  { marginTop: '1px' },
  { opacity: 0.5 },
  { opacity: '0.5' },
  { color: 'RED' },
  { backgroundColor: 'rgb(0, 0, 255)', background: 'red' },
  { '--custom': '1' },
  { width: 120 },
];

/** Expectations written as CSS text: parsed and normalized once, then remembered by the text itself. */
const STRINGS = [
  'color: red',
  'color: blue',
  'COLOR: red',
  'color:red;',
  'color: red; color: blue',
  'color: blue; color: red',
  'display: none',
  'display: block',
  'margin: 1px',
  'margin: 1px; margin-top: bogus',
  'margin-top: 1px',
  '--custom: 1',
  '--Custom: 1',
  'width: 120px',
  'color: red; display: block',
  '',
];

describeCtrlDom('toHaveStyle — https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-style.js', () => {
  test('repeated calls answer as the first and as stock jest-dom', () => {
    document.body.innerHTML = `<div style="display:block;margin:1px;opacity:0.5;color:red;--custom:1;width:120px;background:red"></div>`;
    const el = document.body.firstChild;
    for (let round = 0; round < 3; round++) {
      for (const css of CASES) {
        expect([JSON.stringify(css), (ours.toHaveStyle as any).call(ctx, el, css).pass]).toEqual([
          JSON.stringify(css),
          (stock.toHaveStyle as any).call(ctx, el, css).pass,
        ]);
      }
    }
  });

  test('a remembered CSS string answers for each element and its current style, as stock jest-dom', () => {
    document.body.innerHTML = `<div style="display:block;margin:1px;color:red;--custom:1;width:120px"></div><div style="display:none;color:blue"></div>`;
    const [first, second] = document.body.children;
    const answers = (lib: typeof stock) =>
      [first, second].flatMap((el) =>
        STRINGS.map(
          (css) => `${el.getAttribute('style')} has ${css}: ${(lib.toHaveStyle as any).call(ctx, el, css).pass}`,
        ),
      );
    expect(answers(ours as unknown as typeof stock)).toEqual(answers(stock));
    expect(answers(ours as unknown as typeof stock)).toEqual(answers(stock));
    first.style.color = 'blue';
    second.style.display = 'block';
    expect(answers(ours as unknown as typeof stock)).toEqual(answers(stock));
  });

  test('a value the setter would convert with user code is not remembered', () => {
    document.body.innerHTML = `<div style="width:1px"></div>`;
    const el = document.body.firstChild;
    let calls = 0;
    const width = { toString: () => (++calls, '1px') };
    (ours.toHaveStyle as any).call(ctx, el, { width });
    (ours.toHaveStyle as any).call(ctx, el, { width });
    expect(calls).toBe(2);
  });
});
