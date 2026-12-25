/**
 * Validity of a radio, which depends on its whole radio button group.
 *
 * Spec: HTML §4.10.5.1.18 Radio Button state.
 *   radio button group     https://html.spec.whatwg.org/#radio-button-group
 *   valueMissing (radio)   https://html.spec.whatwg.org/#radio-button-state-(type=radio):suffering-from-being-missing
 *   form owner             https://html.spec.whatwg.org/#reset-the-form-owner
 */
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createWindow } from "@ctrl/dom";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const win: Any = createWindow({ url: "http://localhost/" });
const document = win.document;
afterAll(() => win.close());
beforeEach(() => {
  document.body.innerHTML = "";
});

const byId = (id: string): Any => document.getElementById(id);
const missing = (...radios: Any[]): boolean[] => radios.map((r) => r.validity.valueMissing);

describe("a radio suffering from being missing — https://html.spec.whatwg.org/#radio-button-state-(type=radio):suffering-from-being-missing", () => {
  test.each([
    ["first", "<input type=radio name=g id=a required><input type=radio name=g id=b><input type=radio name=g id=c>"],
    ["middle", "<input type=radio name=g id=a><input type=radio name=g id=b required><input type=radio name=g id=c>"],
    ["last", "<input type=radio name=g id=a><input type=radio name=g id=b><input type=radio name=g id=c required>"],
  ])("required on the %s member only makes every member missing until any is checked", (_, html) => {
    document.body.innerHTML = html;
    const radios = [byId("a"), byId("b"), byId("c")];
    expect(missing(...radios)).toEqual([true, true, true]);
    for (const checked of radios) {
      checked.checked = true;
      expect(missing(...radios)).toEqual([false, false, false]);
      checked.checked = false;
      expect(missing(...radios)).toEqual([true, true, true]);
    }
  });

  test("a group without a required member is valid, and follows `required` as it is added and removed", () => {
    document.body.innerHTML = "<input type=radio name=g id=a><input type=radio name=g id=b>";
    expect(missing(byId("a"), byId("b"))).toEqual([false, false]);
    byId("b").required = true;
    expect(missing(byId("a"), byId("b"))).toEqual([true, true]);
    byId("b").removeAttribute("required");
    expect(missing(byId("a"), byId("b"))).toEqual([false, false]);
  });

  test("a disabled member still counts as required and as checked, and is itself never a candidate", () => {
    document.body.innerHTML = "<input type=radio name=g id=a><input type=radio name=g id=b required disabled>";
    expect(missing(byId("a"), byId("b"))).toEqual([true, true]);
    expect([byId("a").willValidate, byId("b").willValidate]).toEqual([true, false]);
    expect([byId("a").checkValidity(), byId("b").checkValidity()]).toEqual([false, true]);
    byId("b").checked = true;
    expect(byId("a").checkValidity()).toBe(true);
  });

  test("a radio without a name, or with an empty one, is in no group", () => {
    document.body.innerHTML = "<input type=radio id=a required><input type=radio id=b name='' required>";
    expect(missing(byId("a"), byId("b"))).toEqual([false, false]);
  });

  test("a checkbox of the same name is neither a required nor a checked member", () => {
    document.body.innerHTML = "<input type=radio name=g id=a><input type=checkbox name=g id=c required checked>";
    expect(missing(byId("a"))).toEqual([false]);
    byId("a").required = true;
    expect(missing(byId("a"))).toEqual([true]);
    byId("c").type = "radio";
    expect(missing(byId("a"))).toEqual([false]);
  });
});

describe("which radios are in the group — https://html.spec.whatwg.org/#radio-button-group", () => {
  test("two forms and no form are three groups", () => {
    document.body.innerHTML =
      "<form><input type=radio name=g id=a required></form>" +
      "<form><input type=radio name=g id=b><input type=radio name=g id=c></form>" +
      "<input type=radio name=g id=d required checked>";
    expect(missing(byId("a"), byId("b"), byId("c"), byId("d"))).toEqual([true, false, false, false]);
  });

  test("the form attribute moves a radio between groups", () => {
    document.body.innerHTML = "<form id=f><input type=radio name=g id=a></form><input type=radio name=g id=b required>";
    expect(missing(byId("a"), byId("b"))).toEqual([false, true]);
    byId("b").setAttribute("form", "f");
    expect(missing(byId("a"), byId("b"))).toEqual([true, true]);
    byId("b").setAttribute("form", "nothing");
    expect(missing(byId("a"), byId("b"))).toEqual([false, true]);
  });

  test("renaming the required or the checked member", () => {
    document.body.innerHTML =
      "<input type=radio name=g id=a><input type=radio name=g id=b required><input type=radio name=h id=c checked>";
    expect(missing(byId("a"), byId("b"), byId("c"))).toEqual([true, true, false]);
    byId("c").name = "g";
    expect(missing(byId("a"), byId("b"), byId("c"))).toEqual([false, false, false]);
    byId("c").name = "h";
    byId("b").name = "h";
    expect(missing(byId("a"), byId("b"), byId("c"))).toEqual([false, false, false]);
    byId("c").checked = false;
    expect(missing(byId("a"), byId("b"), byId("c"))).toEqual([false, true, true]);
  });

  test("moving the required member to another form, and out of the document", () => {
    document.body.innerHTML =
      "<form id=f><input type=radio name=g id=a><input type=radio name=g id=r required></form>" +
      "<form id=h><input type=radio name=g id=b></form>";
    const required = byId("r");
    expect(missing(byId("a"), byId("b"), required)).toEqual([true, false, true]);
    byId("h").append(required);
    expect(missing(byId("a"), byId("b"), required)).toEqual([false, true, true]);
    required.remove();
    expect(missing(byId("a"), byId("b"), required)).toEqual([false, false, true]);
  });

  test("a shadow tree has its own groups", () => {
    document.body.innerHTML = "<input type=radio name=g id=a required><div id=host></div>";
    const root = byId("host").attachShadow({ mode: "open" });
    root.innerHTML = "<input type=radio name=g><input type=radio name=g>";
    expect(missing(byId("a"), root.firstChild, root.lastChild)).toEqual([true, false, false]);
    root.firstChild.checked = true;
    expect(missing(byId("a"))).toEqual([true]);
    root.firstChild.checked = false;
    root.lastChild.required = true;
    byId("a").checked = true;
    expect(missing(byId("a"), root.firstChild, root.lastChild)).toEqual([false, true, true]);
  });

  test("a detached tree has groups too, with and without a form", () => {
    document.body.innerHTML = "<input type=radio name=g checked>";
    const tree = document.createElement("div");
    tree.innerHTML =
      "<input type=radio name=g><input type=radio name=g required><form><input type=radio name=g><input type=radio name=g></form>";
    const [a, b, c, d] = tree.querySelectorAll("input");
    expect(missing(a, b, c, d)).toEqual([true, true, false, false]);
    a.checked = true;
    d.required = true;
    expect(missing(a, b, c, d)).toEqual([false, false, true, true]);
  });
});

describe("the constraint validation API on a radio — https://html.spec.whatwg.org/#the-constraint-validation-api", () => {
  const flags = [
    "badInput",
    "customError",
    "patternMismatch",
    "rangeOverflow",
    "rangeUnderflow",
    "stepMismatch",
    "tooLong",
    "tooShort",
    "typeMismatch",
    "valueMissing",
  ];
  const setFlags = (r: Any): string[] => flags.filter((flag) => r.validity[flag]);

  test("setCustomValidity and being missing are reported side by side", () => {
    document.body.innerHTML = "<input type=radio name=g id=a><input type=radio name=g id=b required>";
    const a = byId("a");
    expect([setFlags(a), a.validity.valid]).toEqual([["valueMissing"], false]);
    a.setCustomValidity("nope");
    expect([setFlags(a), a.validity.valid, a.validationMessage]).toEqual([
      ["customError", "valueMissing"],
      false,
      "nope",
    ]);
    byId("b").checked = true;
    expect([setFlags(a), a.validity.valid, a.checkValidity()]).toEqual([["customError"], false, false]);
    a.setCustomValidity("");
    expect([setFlags(a), a.validity.valid, a.validationMessage, a.checkValidity()]).toEqual([[], true, "", true]);
  });

  test("checkValidity, reportValidity, :invalid and the message agree with valueMissing", () => {
    document.body.innerHTML = "<input type=radio name=g id=a><input type=radio name=g id=b required>";
    const a = byId("a");
    let events = 0;
    a.addEventListener("invalid", () => events++);
    expect([a.checkValidity(), a.reportValidity(), a.matches(":invalid"), events]).toEqual([false, false, true, 2]);
    expect(a.validationMessage).not.toBe("");
    a.checked = true;
    expect([a.checkValidity(), a.reportValidity(), a.matches(":invalid"), events]).toEqual([true, true, false, 2]);
    expect(a.validationMessage).toBe("");
  });
});

// --- randomized ---------------------------------------------------------------------------------

test("a form with a live controls list checks only its own required and checked radios", () => {
  document.body.innerHTML = `
    <form id=f><input id=a type=radio name=g><input id=b type=radio name=g></form>
    <form><input type=radio name=g required checked><input type=radio name=g></form>`;
  const form = byId("f");
  const a = byId("a");
  const b = byId("b");
  expect(form.elements.length).toBe(2);
  expect(missing(a, b)).toEqual([false, false]);
  b.required = true;
  expect(missing(a, b)).toEqual([true, true]);
  a.checked = true;
  expect(missing(a, b)).toEqual([false, false]);
  b.checked = true;
  expect(a.checked).toBe(false);
  expect(form.checkValidity()).toBe(true);
});
