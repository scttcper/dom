/**
 * Downstream repro (Sentry: scrapsProviders/pictureInPicture.spec.tsx, both tests; ctrl-dom-full
 * only, `--shims jest-dom`).
 *
 * The spec fakes a Document Picture-in-Picture window with a document from
 * `document.implementation.createHTMLDocument('pip')` and gives it the page's window:
 * `Object.defineProperty(pip.document, 'defaultView', {value: window})`. It then asserts
 * `expect(pip.document.body).toHaveClass('theme-light')`.
 *
 * Upstream jest-dom's `checkHtmlElement` (src/utils.js) reads the public
 * `element.ownerDocument.defaultView`, sees the window, and checks
 * `element instanceof window.HTMLElement`: it passes. @ctrl/dom/jest-dom's fast path
 * (packages/jest-dom/src/utils.ts `checkHtmlElement`, and `checkNode` above it) reads the
 * document's internal browsing-context window instead (`impl.doc[$window]`), which is null for a
 * `createHTMLDocument()` document, and throws "received value must be an HTMLElement or an
 * SVGElement" without looking at the overridden `defaultView`.
 *
 * Upstream: https://github.com/testing-library/jest-dom/blob/v7.0.1/src/utils.js
 *           (checkHasWindow / checkHtmlElement)
 * Owner: jest-dom. Both cases run on @ctrl/dom; the comparison package is stock jest-dom.
 */
import { afterEach, describe, expect, test } from "vitest";
import { createWindow, installGlobals } from "../../../packages/dom/src/index.ts";
import * as ours from "../../../packages/jest-dom/src/matchers.ts";
import { requireFromReact } from "./engines.ts";

const implementations = {
  stock: () => requireFromReact("@testing-library/jest-dom/matchers") as typeof ours,
  "ctrl-dom": () => ours,
};

let uninstall: (() => void) | null = null;
afterEach(() => {
  uninstall?.();
  uninstall = null;
});

describe.each(Object.keys(implementations) as Array<keyof typeof implementations>)(
  "jest-dom %s on @ctrl/dom",
  (impl) => {
    test("toHaveClass accepts an element whose document's defaultView was overridden with a window", () => {
      const window = createWindow({ url: "http://localhost/" });
      uninstall = installGlobals(window, globalThis as never);
      const matchers = implementations[impl]();
      expect.extend({ toHaveClassUnderTest: matchers.toHaveClass });

      const pipDocument = document.implementation.createHTMLDocument("pip");
      Object.defineProperty(pipDocument, "defaultView", { value: window });
      pipDocument.body.className = "theme-light app-body";

      (expect(pipDocument.body) as any).toHaveClassUnderTest("theme-light", "app-body");
    });
  },
);
