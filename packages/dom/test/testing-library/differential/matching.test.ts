/**
 * Differential tests of how a query's matcher is compared with what the DOM has: the text of
 * *ByText and the role string of *ByRole. @ctrl/dom/testing-library takes shortcuts here
 * (src/matches.ts: an ASCII comparison that allocates nothing; src/queries/role.ts: a matcher
 * specialized for one explicit role token), and each has to agree with stock
 * @testing-library/dom@10.4.2 on jsdom for every input, including the ones the shortcut does not
 * apply to.
 *
 * Spec of record: the stock library's behavior.
 *   matches / fuzzyMatches — https://github.com/testing-library/dom-testing-library/blob/v10.4.1/src/matches.ts
 *   queryAllByRole — https://github.com/testing-library/dom-testing-library/blob/v10.4.1/src/queries/role.ts
 * The case conversion fuzzyMatches relies on:
 *   String.prototype.toLowerCase — https://tc39.es/ecma262/#sec-string.prototype.tolowercase
 *   (full case mappings, so one code point can become two: U+0130 İ → i + U+0307)
 */

import { describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import * as stock from '@testing-library/dom';
import * as ours from '../../../src/testing-library/index.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Lib = typeof stock;

function jsdomContainer(html: string): any {
  return new JSDOM(
    `<!doctype html><html><body><div id="root">${html}</div></body></html>`,
  ).window.document.getElementById('root');
}

function ctrlDomContainer(html: string): any {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  return document.getElementById('root');
}

/** Strings whose case, width or whitespace is where a hand-written comparison goes wrong. */
const TEXTS = [
  'Save',
  'save',
  'SAVE',
  ' Save ',
  'Save\n  changes',
  'Save changes',
  'Save changes',
  ' ',
  'Straße',
  'STRASSE',
  'strasse',
  'İstanbul',
  'istanbul',
  'i̇stanbul',
  'ISTANBUL',
  'İ',
  'ı',
  'K',
  'K',
  'k',
  'Σίσυφος',
  'ΣΊΣΥΦΟΣ',
  'σίσυφοσ',
  // U+FEFF is whitespace to the normalizer and case-ignorable to toLowerCase: collapsed to a
  // space it leaves the Σ before it word-final (ς); left in place the Σ is medial (σ).
  'ΑΣ\uFEFFΑ',
  'ας',
  'ασ',
  'é',
  'é',
  'É',
  'ﬁ',
  'FI',
  'ǅ',
  'ǆ',
  'ß',
  'ẞ',
  'SS',
  'a.b*c',
  'Option 1',
  'x  y',
  'x y',
  '日本語',
  // Longer than the needles the allocation-free ASCII search takes (src/matches.ts textMatcher).
  'The quick brown fox jumps over the lazy dog',
  'THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG',
  'the quick brown fox jumps over the lazy cat',
  'He said: the quick brown fox jumps over the lazy dog, twice',
  'quick brown fox jumps over the lazy',
];

describe('text matching — https://github.com/testing-library/dom-testing-library/blob/v10.4.1/src/matches.ts', () => {
  test.each([
    ['fuzzyMatches (exact: false)', false],
    ['matches (exact: true)', true],
  ])('%s finds the same elements as stock for every pair of text and matcher', (_name, exact) => {
    const count = (lib: Lib, container: any, matcher: string) =>
      lib.queryAllByText(container, matcher, { exact }).length;
    const disagreements: string[] = [];
    for (const text of TEXTS) {
      const theirs = jsdomContainer('<p></p>');
      const mine = ctrlDomContainer('<p></p>');
      theirs.firstChild.textContent = text;
      mine.firstChild.textContent = text;
      const differing = TEXTS.filter(
        (matcher) => count(ours as unknown as Lib, mine, matcher) !== count(stock, theirs, matcher),
      );
      disagreements.push(...differing.map((matcher) => `${JSON.stringify(text)} with ${JSON.stringify(matcher)}`));
    }
    expect(disagreements).toEqual([]);
  });

  test('a matcher with a character whose lowercase is two code units (İ) still matches itself', () => {
    const container = ctrlDomContainer('<p>İstanbul</p><p>istanbul</p>');
    const texts = (matcher: string) =>
      ours.queryAllByText(container, matcher, { exact: false }).map((el: any) => el.textContent);
    expect(texts('İstanbul')).toEqual(['İstanbul']);
    expect(texts('İ')).toEqual(['İstanbul']);
    expect(texts('istanbul')).toEqual(['istanbul']);
  });
});

const ROLE_MARKUP = `<button>native</button><div role="button">explicit</div><div role="button link">first of two</div>
<div role="link button">second of two</div><div role=" button">leading space</div><div role="BUTTON">uppercase</div>
<div role="foo button">after unknown</div><div role="presentation button">after presentation</div>
<div role="">empty</div><div role=" ">blank</div><div>no role</div><div role="button\tlink">tab separated</div><a href="#">anchor</a><input type="button" value="input"><h1>heading</h1>`;

const ROLES = [
  'button',
  ' button',
  'button ',
  'BUTTON',
  'Button',
  'button link',
  'link button',
  'link',
  'foo',
  '',
  ' ',
  'presentation',
  'none',
  'generic',
  'heading',
  ' heading ',
];

const ROLE_OPTIONS: Array<[name: string, options: Record<string, unknown> | undefined]> = [
  ['no options', undefined],
  ['queryFallbacks', { queryFallbacks: true }],
  ['hidden', { hidden: true }],
  ['a name', { name: /./ }],
  ['hidden and queryFallbacks', { hidden: true, queryFallbacks: true }],
];

describe('role string matching — https://github.com/testing-library/dom-testing-library/blob/v10.4.1/src/queries/role.ts', () => {
  test.each(ROLE_OPTIONS)('with %s, every role string finds the elements stock finds', (_name, options) => {
    const found = (lib: Lib, container: any) =>
      Object.fromEntries(
        ROLES.map((role) => [
          JSON.stringify(role),
          lib.queryAllByRole(container, role, options as never).map((el: any) => el.textContent || el.value),
        ]),
      );
    expect(found(ours as unknown as Lib, ctrlDomContainer(ROLE_MARKUP))).toEqual(
      found(stock, jsdomContainer(ROLE_MARKUP)),
    );
  });

  test.each([
    ['undefined', undefined],
    ['a number', 1],
    ['a RegExp', /button/],
    ['a String object', new String('button')],
  ])("%s as the role finds nothing, as upstream's === on the role does", (_name, role) => {
    const theirs = stock.queryAllByRole(jsdomContainer(ROLE_MARKUP), role as never);
    expect(ours.queryAllByRole(ctrlDomContainer(ROLE_MARKUP), role as never)).toEqual([]);
    expect(theirs).toEqual([]);
  });

  test('a role string is one role, not the role attribute: neither a token list nor padded text matches (queryAllByRole, role.ts roleMatcher)', () => {
    const container = ctrlDomContainer(ROLE_MARKUP);
    const texts = (role: string) =>
      ours.queryAllByRole(container, role).map((el: any) => el.textContent || (el as any).value);
    expect(texts('button link')).toEqual([]);
    expect(texts(' button')).toEqual([]);
    expect(texts('')).toEqual([]);
    expect(texts('button')).toEqual(['native', 'explicit', 'first of two', 'input']);
  });
});
