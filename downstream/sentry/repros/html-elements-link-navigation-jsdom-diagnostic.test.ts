/**
 * Downstream repro — FIXTURE ASSUMPTION (Sentry: dropdownMenu.spec.tsx "navigates to link on meta
 * key", commandPalette featureFlagCommandPaletteActions.spec.tsx).
 *
 *   // JSDOM throws an error on navigation to random urls. [...]
 *   expect(errorSpy).toHaveBeenCalled();
 *
 * Activating an `<a href>` that leaves the document makes jsdom report
 * "Error: Not implemented: navigation (except hash changes)" through its virtual console, which
 * Jest's jsdom environment forwards to `console.error`. The Sentry tests assert that this
 * console.error happened. @ctrl/dom never navigates (docs/deviations.md "Links never navigate"),
 * but under the jsdom compat profiles it reports the same diagnostic (window/not-implemented.ts)
 * to the handler its environments install, which forwards it to `console.error`.
 * Owner: html-elements (HTMLAnchorElement activation behaviour).
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { forwardNotImplemented, setNotImplementedHandler } from "@ctrl/dom/internal";
import { engines, requireFromReact } from "../../lib/engines.ts";

const { JSDOM, VirtualConsole } = requireFromReact("jsdom");

async function clickCrossDocumentLink(window: any): Promise<void> {
  window.document.body.innerHTML = '<a href="/test2">Item</a>';
  window.document.querySelector("a").click();
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("clicking a cross-document link [jsdom]", () => {
  test("reports jsdom's 'Not implemented: navigation' diagnostic", async () => {
    const errors: string[] = [];
    // jsdom's virtual console: Jest's environment forwards "jsdomError" to console.error.
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", (e: Error) => errors.push(e.message));
    await clickCrossDocumentLink(new JSDOM("", { url: "http://localhost/", virtualConsole }).window);
    expect(errors.join("\n")).toMatch(/Not implemented: navigation/);
  });
});

describe("clicking a cross-document link [ctrl-dom]", () => {
  afterEach(() => {
    setNotImplementedHandler(null);
    vi.restoreAllMocks();
  });

  test("reports jsdom's 'Not implemented: navigation' diagnostic", async () => {
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void errors.push(String(args[0])));
    // What @ctrl/dom's environments install (window/environment.ts).
    setNotImplementedHandler(forwardNotImplemented(console));
    await clickCrossDocumentLink(engines["ctrl-dom"]());
    expect(errors.join("\n")).toMatch(/Not implemented: navigation/);
  });
});
