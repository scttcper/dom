/**
 * The memo behind computedVisibility() and pointerEvents().
 *
 * Both are inherited, so css/cascade.ts answers them by walking up from the element, and remembers
 * on each node of the walk that it and its ancestors were found `visible` / `auto` at the
 * document's current version and style version (NodeCache.fastVis*, fastPe*). The memo is only
 * right while every change that can alter either property moves one of those two versions. Each
 * case here primes the memo, makes one such change, and expects the fast path to give what a
 * computed style declaration gives.
 *
 * Specs:
 *   CSS Display 4 §4 visibility — https://drafts.csswg.org/css-display-4/#visibility
 *   CSS UI 4 pointer-events — https://drafts.csswg.org/css-ui-4/#pointer-events-control
 *   CSS Cascade 5 §7.2 inheritance — https://drafts.csswg.org/css-cascade-5/#inheriting
 *   CSSOM §9 getComputedStyle — https://drafts.csswg.org/cssom/#dom-window-getcomputedstyle
 */
import { describe, expect, onTestFinished, test } from 'vitest';
import { createWindow } from '@ctrl/dom';
import { $impl, computedVisibility, pointerEvents } from '@ctrl/dom/internal';

/* eslint-disable @typescript-eslint/no-explicit-any */

const HIDE = 'visibility:hidden;pointer-events:none';
const PAGE = `<!doctype html><html><head><style>.unused{color:red}.plain{color:blue}.off{${HIDE}}[data-off],[aria-busy=true]{${HIDE}}.var{visibility:var(--v, visible);pointer-events:var(--pe, auto)}</style></head>
<body><div id=hidden style="${HIDE}"></div><div id=parent><span id=target>t</span></div></body></html>`;

type Change = (document: any, target: any, parent: any, window: any) => void;
const sheetOf = (document: any) => document.querySelector('style').sheet;

/** [what changes, the change, computed visibility and pointer-events of the target afterwards]. */
const CHANGES: Array<[name: string, change: Change, after: [visibility: string, pointerEvents: string]]> = [
  ["the element's own inline visibility", (_d, target) => (target.style.visibility = 'hidden'), ['hidden', 'auto']],
  [
    "the element's own inline pointer-events",
    (_d, target) => (target.style.pointerEvents = 'none'),
    ['visible', 'none'],
  ],
  [
    "an ancestor's inline style, one property at a time",
    (_d, _t, parent) => {
      parent.style.visibility = 'hidden';
      parent.style.setProperty('pointer-events', 'none');
    },
    ['hidden', 'none'],
  ],
  ["an ancestor's style.cssText", (_d, _t, parent) => (parent.style.cssText = HIDE), ['hidden', 'none']],
  ["an ancestor's style attribute", (_d, _t, parent) => parent.setAttribute('style', HIDE), ['hidden', 'none']],
  ["the body's inline style", (document) => (document.body.style.cssText = HIDE), ['hidden', 'none']],
  [
    "the root element's inline style",
    (document) => (document.documentElement.style.cssText = HIDE),
    ['hidden', 'none'],
  ],
  ['a class that a rule matches', (_d, _t, parent) => parent.classList.add('off'), ['hidden', 'none']],
  ['className on the body', (document) => (document.body.className = 'off'), ['hidden', 'none']],
  ['a data attribute a rule selects on', (_d, _t, parent) => parent.setAttribute('data-off', ''), ['hidden', 'none']],
  [
    'an aria attribute a rule selects on',
    (_d, _t, parent) => parent.setAttribute('aria-busy', 'true'),
    ['hidden', 'none'],
  ],
  [
    'moving the element under a hidden ancestor',
    (document, target) => document.getElementById('hidden').append(target),
    ['hidden', 'none'],
  ],
  ['insertRule', (document) => sheetOf(document).insertRule(`#parent{${HIDE}}`, 0), ['hidden', 'none']],
  [
    'a text node appended to the style element',
    (document) => {
      document.querySelector('style').append(document.createTextNode(`#parent{${HIDE}}`));
    },
    ['hidden', 'none'],
  ],
  [
    'a new style element',
    (document) => {
      document.head.appendChild(document.createElement('style')).textContent = `#parent{${HIDE}}`;
    },
    ['hidden', 'none'],
  ],
  [
    'selectorText of a rule that declares both',
    (document) => (sheetOf(document).cssRules[2].selectorText = '#parent'),
    ['hidden', 'none'],
  ],
  [
    'a declaration added to a rule that already matches',
    (document, _t, parent) => {
      parent.className = 'plain';
      void computedVisibility(parent.firstChild[$impl]);
      void pointerEvents(parent.firstChild[$impl]);
      sheetOf(document).cssRules[1].style.cssText = HIDE;
    },
    ['hidden', 'none'],
  ],
  [
    'a sheet disabled and enabled again',
    (document) => {
      const sheet = sheetOf(document);
      sheet.insertRule(`#parent{${HIDE}}`, 0);
      sheet.disabled = true;
      sheet.disabled = false;
    },
    ['hidden', 'none'],
  ],
  [
    'the media attribute of a style element starting to match',
    (document) => {
      const style = document.head.appendChild(document.createElement('style'));
      style.media = '(max-width: 1px)';
      style.textContent = `#parent{${HIDE}}`;
      void computedVisibility(document.getElementById('target')[$impl]);
      void pointerEvents(document.getElementById('target')[$impl]);
      style.media = 'all';
    },
    ['hidden', 'none'],
  ],
  [
    'adoptedStyleSheets',
    (document, _t, _p, window) => {
      const sheet = new window.CSSStyleSheet();
      sheet.replaceSync(`#parent{${HIDE}}`);
      document.adoptedStyleSheets = [sheet];
    },
    ['hidden', 'none'],
  ],
  [
    'replaceSync on an adopted sheet',
    (document, target, _p, window) => {
      const sheet = new window.CSSStyleSheet();
      document.adoptedStyleSheets = [sheet];
      void computedVisibility(target[$impl]);
      void pointerEvents(target[$impl]);
      sheet.replaceSync(`#parent{${HIDE}}`);
    },
    ['hidden', 'none'],
  ],
  [
    'a custom property that var() reads',
    (document, target, parent) => {
      parent.className = 'var';
      void computedVisibility(target[$impl]);
      void pointerEvents(target[$impl]);
      document.documentElement.style.setProperty('--v', 'hidden');
      document.documentElement.style.setProperty('--pe', 'none');
    },
    ['hidden', 'none'],
  ],
  [
    'a shadow tree whose :host rule applies to the parent',
    (_d, _t, parent) => {
      parent.attachShadow({ mode: 'open' }).innerHTML = `<style>:host{${HIDE}}</style><slot></slot>`;
    },
    ['hidden', 'none'],
  ],
  [
    'an inline style removed and set again',
    (_d, target, parent) => {
      parent.style.cssText = HIDE;
      void computedVisibility(target[$impl]);
      parent.removeAttribute('style');
      void computedVisibility(target[$impl]);
      void pointerEvents(target[$impl]);
      parent.style.cssText = HIDE;
    },
    ['hidden', 'none'],
  ],
  [
    'a rule deleted, so the element is visible again',
    (document, target, parent) => {
      parent.className = 'off';
      void computedVisibility(target[$impl]);
      void pointerEvents(target[$impl]);
      sheetOf(document).deleteRule(2);
    },
    ['visible', 'auto'],
  ],
  [
    'the style element removed',
    (document, target, parent) => {
      parent.className = 'off';
      void computedVisibility(target[$impl]);
      void pointerEvents(target[$impl]);
      document.querySelector('style').remove();
    },
    ['visible', 'auto'],
  ],
];

describe('inherited visibility and pointer-events after a change — https://drafts.csswg.org/css-cascade-5/#inheriting', () => {
  test.each(CHANGES)('%s', (_name, change, after) => {
    const window: any = createWindow({ html: PAGE });
    onTestFinished(() => window.close());
    const document = window.document;
    const target = document.getElementById('target');
    // Prime: every node from the target up is remembered as visible and auto.
    expect([computedVisibility(target[$impl]), pointerEvents(target[$impl])]).toEqual(['visible', 'auto']);
    change(document, target, document.getElementById('parent'), window);
    const computed = window.getComputedStyle(target);
    expect([computed.visibility, computed.pointerEvents]).toEqual(after);
    expect([computedVisibility(target[$impl]), pointerEvents(target[$impl])]).toEqual(after);
  });
});
