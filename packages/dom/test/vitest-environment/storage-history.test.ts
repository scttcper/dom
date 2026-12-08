// @vitest-environment ctrl-dom
/**
 * HTML Standard — Window.localStorage: https://html.spec.whatwg.org/#dom-localstorage
 * HTML Standard — The History interface: https://html.spec.whatwg.org/#the-history-interface
 */
import { describe, expect, test } from "vitest";

describe("The History interface — https://html.spec.whatwg.org/#the-history-interface", () => {
  test("pushState updates the global location and history state", () => {
    history.pushState({ a: 1 }, "", "/next");
    expect(location.pathname).toBe("/next");
    expect(history.state).toEqual({ a: 1 });
  });
});

describe("Window.localStorage — https://html.spec.whatwg.org/#dom-localstorage", () => {
  test("setItem stores a value that getItem reads through the global", () => {
    localStorage.setItem("k", "v");
    expect(localStorage.getItem("k")).toBe("v");
  });
});
