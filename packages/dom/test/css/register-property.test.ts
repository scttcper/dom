/**
 * CSS.registerProperty(): name validation and the registered property set. @ctrl/dom records the
 * name only (no syntax validation, initial values or inheritance).
 *
 * Spec: CSS Properties and Values API 1, "The registerProperty() function" —
 *   https://drafts.css-houdini.org/css-properties-values-api/#the-registerproperty-function
 *   (step 1: the property set is the [[registeredPropertySet]] of the current global object's
 *   associated Document)
 *
 * The `CSS` namespace object is shared by every window (docs/deviations.md), so "the current
 * global object" is @ctrl/dom's current window, and the process-wide fallback set when there is
 * none. The error names are compared with jsdom (differential); the messages are Chromium's, as
 * @ctrl/dom has always thrown them (jsdom words its own).
 */
import { afterEach, describe, expect, test } from "vitest";
import { JSDOM } from "jsdom";
import { createWindow, currentWindowOrNull, CSS, type Window } from "@ctrl/dom";

const opened: Window[] = [];
const open = (): Window => {
  const w = createWindow();
  opened.push(w);
  return w;
};
afterEach(() => {
  for (const w of opened.splice(0)) w.close();
});

/** The thrown error's constructor name, `name` and message. */
function thrown(fn: () => void): [string, string, string] {
  try {
    fn();
  } catch (e) {
    const err = e as Error;
    return [err.constructor.name, err.name, err.message];
  }
  return ["", "", "did not throw"];
}

describe("registerProperty() — https://drafts.css-houdini.org/css-properties-values-api/#the-registerproperty-function", () => {
  test("WebIDL: a definition without a name throws TypeError", () => {
    open();
    expect(thrown(() => CSS.registerProperty({} as { name: string }))).toEqual([
      "TypeError",
      "TypeError",
      "Failed to execute 'registerProperty' on 'CSS': required member name is undefined.",
    ]);
  });

  test("step 2: a name that is not a custom property name string throws SyntaxError", () => {
    open();
    expect(thrown(() => CSS.registerProperty({ name: "color", syntax: "*", inherits: false }))).toEqual([
      "DOMException",
      "SyntaxError",
      "Failed to execute 'registerProperty' on 'CSS': Custom property names must start with '--'.",
    ]);
  });

  test("step 2: a name already in the current window's property set throws InvalidModificationError", () => {
    open();
    CSS.registerProperty({ name: "--registered-twice", syntax: "*", inherits: false });
    expect(thrown(() => CSS.registerProperty({ name: "--registered-twice", syntax: "*", inherits: true }))).toEqual([
      "DOMException",
      "InvalidModificationError",
      "Failed to execute 'registerProperty' on 'CSS': The name provided has already been registered.",
    ]);
  });

  test("step 1: the property set is the document's, so the next window (after the first closed, as between test files) registers the same name", () => {
    open();
    CSS.registerProperty({ name: "--per-document", syntax: "<length>", inherits: false, initialValue: "0px" });
    opened.pop()!.close();
    open();
    expect(thrown(() => CSS.registerProperty({ name: "--per-document", syntax: "*", inherits: false }))).toEqual([
      "",
      "",
      "did not throw",
    ]);
    expect(thrown(() => CSS.registerProperty({ name: "--per-document", syntax: "*", inherits: false }))[1]).toBe(
      "InvalidModificationError",
    );
  });

  test("the error names of an invalid name, a duplicate in one window and a name registered by a closed window agree with jsdom (differential: jsdom)", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scenario = (make: () => any): string[] => {
      const a = make();
      const names = [
        thrown(() => a.CSS.registerProperty({ name: "color", syntax: "*", inherits: false }))[1],
        thrown(() => a.CSS.registerProperty({ name: "--differential", syntax: "*", inherits: false }))[1],
        thrown(() => a.CSS.registerProperty({ name: "--differential", syntax: "*", inherits: false }))[1],
      ];
      a.close();
      const b = make();
      names.push(thrown(() => b.CSS.registerProperty({ name: "--differential", syntax: "*", inherits: false }))[1]);
      b.close();
      return names;
    };
    const ours = scenario(createWindow);
    expect(ours).toEqual(scenario(() => new JSDOM("").window));
    expect(ours).toEqual(["SyntaxError", "", "InvalidModificationError", ""]);
  });

  test("without a current window, the process-wide fallback set rejects a duplicate", () => {
    expect(currentWindowOrNull()).toBeNull();
    CSS.registerProperty({ name: "--no-window", syntax: "*", inherits: false });
    expect(thrown(() => CSS.registerProperty({ name: "--no-window", syntax: "*", inherits: false }))).toEqual([
      "DOMException",
      "InvalidModificationError",
      "Failed to execute 'registerProperty' on 'CSS': The name provided has already been registered.",
    ]);
  });
});
