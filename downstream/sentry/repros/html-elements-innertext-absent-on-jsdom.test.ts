/**
 * Downstream repro — JSDOM QUIRK the test depends on, not a bug (Sentry:
 * arithmeticBuilder/token/index.spec.tsx "token ArithmeticTokenFunction shows the full argument
 * in a tooltip when it is truncated": `findByText('span.duration')` finds two elements).
 *
 * Scraps' useAutosizeInput (static/packages/scraps/src/input/useAutosizeInput.tsx) measures an
 * input's text with an invisible sizing div appended to <body>:
 *
 *   sizingDiv.style.opacity = '0'; ...
 *   document.body.appendChild(sizingDiv);
 *   sizingDiv.innerText = input.value || input.placeholder;
 *
 * jsdom has no `innerText`, so the assignment only creates an expando property and the div stays
 * empty. @ctrl/dom implements innerText in every compat profile (window/compat.ts, docs/deviations.md
 * "HTML ... innerText"), so the div holds "span.duration" — as in a browser — and the tooltip's
 * text is no longer the only match for `*ByText` (which ignores opacity). The upstream assertion
 * only passes where `innerText` is missing.
 *
 * Options for the owner: keep (recommended: browser behavior; the test would fail in a browser
 * too), or expose `innerText`/`outerText` only in the "modern" profile for jsdom parity.
 * Spec: https://html.spec.whatwg.org/#the-innertext-idl-attribute
 * Owner: html-elements (HTMLElement innerText) / window (compat profiles).
 */
import { describe, expect, test } from "vitest";
import { engines } from "../../lib/engines.ts";

// Open on ctrl-dom (TRIAGE.md #20): kept as browser behavior until the owner decides.
describe.each([
  ["jsdom", test],
  ["ctrl-dom", test.fails],
] as const)("HTMLElement.innerText under the jsdom compat profiles [%s]", (engine, it) => {
  it("assigning innerText leaves an element without text, as jsdom (no innerText) does", () => {
    const window = engines[engine]();
    const sizingDiv = window.document.createElement("div");
    window.document.body.appendChild(sizingDiv);
    sizingDiv.innerText = "span.duration";
    expect(sizingDiv.textContent).toBe("");
    expect("innerText" in window.HTMLElement.prototype).toBe(false);
  });
});
