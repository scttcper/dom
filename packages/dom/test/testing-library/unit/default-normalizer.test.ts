/**
 * The default text normalizer (packages/testing-library/src/matches.ts `getDefaultNormalizer`)
 * returns its input unchanged when trimming and collapsing whitespace would not change it, and
 * otherwise matches upstream exactly. `textMatcher` (the per-query matcher, ours) rejects
 * candidates before normalizing them and must agree with `matches` / `fuzzyMatches`.
 *
 * Upstream: https://github.com/testing-library/dom-testing-library/blob/main/src/matches.ts
 * (`text.trim()`, `text.replace(/\s+/g, ' ')`); `\s` and `String.prototype.trim` share one
 * character set: https://tc39.es/ecma262/#sec-compiletocharset,
 * https://tc39.es/ecma262/#sec-string.prototype.trim
 */
import { describe, expect, test, vi } from 'vitest';
import { getDefaultNormalizer } from '../../../src/testing-library/index.ts';
import { fuzzyMatches, matches, makeNormalizer, textMatcher } from '../../../src/testing-library/matches.ts';

const SAMPLES = [
  '',
  ' ',
  '  ',
  'a',
  'Row 12 label',
  ' leading',
  'trailing ',
  'two  spaces',
  'tab\there',
  'new\nline',
  ' nbsp',
  'nbsp inside',
  'ideographic　space',
  'zero﻿width',
  'line separator',
  ' \t mixed \n runs   ',
  'x\r\ny',
];

describe('getDefaultNormalizer — fast path returns the input when nothing changes', () => {
  const collapse = (text: string) => text.replace(/\s+/g, ' ');
  test.each([
    { trim: true, collapseWhitespace: true, upstream: (text: string) => collapse(text.trim()) },
    { trim: true, collapseWhitespace: false, upstream: (text: string) => text.trim() },
    { trim: false, collapseWhitespace: true, upstream: collapse },
    { trim: false, collapseWhitespace: false, upstream: (text: string) => text },
  ])(
    "trim=$trim collapseWhitespace=$collapseWhitespace: same result as upstream's two passes",
    ({ trim, collapseWhitespace, upstream }) => {
      const normalize = getDefaultNormalizer({ trim, collapseWhitespace });
      for (const s of SAMPLES) expect(normalize(s), JSON.stringify(s)).toBe(upstream(s));
    },
  );
});

describe('textMatcher — same answers as matches / fuzzyMatches', () => {
  const matchers = [...SAMPLES, 'Row', 'label', 'Row 12', 'tab here', 'new line', 12, 0];
  const texts = [...SAMPLES, null, 'Row 12', ' Row 12 ', 'Row\t12', 'Row  12\n', '12', ' 12', 'xRow 12', 'Row 12x'];
  for (const [exact, oracle] of [
    [true, matches],
    [false, fuzzyMatches],
  ] as const) {
    for (const [label, options] of [
      ['the default normalizer', {}],
      ['trim: false', { trim: false }],
      ['a custom normalizer', { normalizer: (t: string) => t.toUpperCase() }],
    ] as const) {
      test(`exact=${exact}, ${label}`, () => {
        const normalizer = makeNormalizer(options);
        for (const m of matchers) {
          const match = textMatcher(exact, m, normalizer);
          for (const t of texts) {
            const expected = oracle(t, null, m, normalizer);
            expect(match(t, null), `${JSON.stringify(m)} vs ${JSON.stringify(t)}`).toBe(expected);
          }
        }
      });
    }
  }

  test('RegExp matchers: same answers, call for call, as matches with the default normalizer', () => {
    class Sub extends RegExp {}
    const ownExec = /Row/;
    let execCalls = 0;
    Object.defineProperty(ownExec, 'exec', {
      value(this: RegExp, s: string) {
        execCalls++;
        return RegExp.prototype.exec.call(this, s);
      },
    });
    const regexes = () => [
      /Row/,
      /^Row 12$/,
      /^$/,
      /x*/,
      /row/i,
      /\s/,
      /12/g,
      /Row/y,
      new Sub('Row'),
      ownExec,
      /^\S+$/u,
    ];
    const normalizer = makeNormalizer({});
    // Fresh RegExp objects for each side: `g`/`y` carry lastIndex from call to call.
    const ours = regexes().map((m) => textMatcher(true, m, normalizer));
    const theirs = regexes();
    const order = [...texts, '', '', null, '', 'Row 12'];
    // Both sides warn each time they reset a global RegExp's lastIndex (`/12/g` here), as
    // upstream does: keep the warnings out of the test output.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (let i = 0; i < ours.length; i++) {
        for (const t of order) {
          const expected = matches(t, null, theirs[i]!, normalizer);
          expect(ours[i]!(t, null), `${String(theirs[i])} vs ${JSON.stringify(t)}`).toBe(expected);
        }
      }
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('reset the lastIndex'));
    } finally {
      warn.mockRestore();
    }
    // An own `exec` runs for every candidate, empty ones included (no shortcut).
    expect(execCalls).toBe(2 * order.filter((t) => typeof t === 'string').length);
  });

  test('a null matcher still throws only once there is a text to match', () => {
    const match = textMatcher(true, null as never, makeNormalizer({}));
    expect(match(null, null)).toBe(false);
    expect(() => match('text', null)).toThrow('It looks like null was passed instead of a matcher');
  });
});
