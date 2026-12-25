/**
 * Validity of a radio, which depends on its whole radio button group.
 *
 * Spec: HTML §4.10.5.1.18 Radio Button state.
 *   radio button group     https://html.spec.whatwg.org/#radio-button-group
 *   valueMissing (radio)   https://html.spec.whatwg.org/#radio-button-state-(type=radio):suffering-from-being-missing
 *   form owner             https://html.spec.whatwg.org/#reset-the-form-owner
 *
 * The group is searched for a required and for a checked member, testing a candidate's own state
 * before whether it is in the group. The randomized test compares every read with the spec text
 * applied to every radio there is.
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

/** https://html.spec.whatwg.org/#reset-the-form-owner, for controls no parser associated. */
function specFormOwner(el: Any): Any {
  const root = el.getRootNode();
  if (el.isConnected && el.hasAttribute("form")) {
    const target = [...root.querySelectorAll("[id]")].find((e: Any) => e.id === el.getAttribute("form"));
    return target?.localName === "form" ? target : null;
  }
  return el.closest("form");
}

/** https://html.spec.whatwg.org/#radio-button-group */
function specGroup(el: Any, all: Any[]): Any[] {
  const name = el.getAttribute("name");
  if (!name) return [];
  return all.filter(
    (o) =>
      o.type === "radio" &&
      o.getAttribute("name") === name &&
      o.getRootNode() === el.getRootNode() &&
      specFormOwner(o) === specFormOwner(el),
  );
}

/** Everything a radio reports that depends on its group, from the spec text. */
function specState(el: Any, all: Any[]) {
  const group = specGroup(el, all);
  const noneChecked = !group.some((o) => o.checked);
  const valueMissing = noneChecked && group.some((o) => o.hasAttribute("required"));
  const customError = el.dataset.error === "x";
  const valid = !valueMissing && !customError;
  return {
    valueMissing,
    customError,
    badInput: false,
    valid,
    checkValidity: valid || el.disabled,
    invalid: !valid && !el.disabled,
    indeterminate: !el.checked && noneChecked,
  };
}

function actualState(el: Any) {
  const { valueMissing, customError, badInput, valid } = el.validity;
  return {
    valueMissing,
    customError,
    badInput,
    valid,
    checkValidity: el.checkValidity(),
    invalid: el.matches(":invalid"),
    indeterminate: el.matches(":indeterminate"),
  };
}

/** A small deterministic generator (xorshift32): random(n) is an integer in [0, n). */
function generator(seed: number): (n: number) => number {
  let s = Math.imul(seed, 2654435761) >>> 0;
  return (n) => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s % n;
  };
}

/** Random edits over two forms, no form, a shadow tree, a detached tree and a second document. */
function randomRadios(seed: number) {
  const random = generator(seed);
  const pick = <V>(from: V[]): V => from[random(from.length)];
  document.body.innerHTML = "<form id=f1><div></div></form><form id=f2></form><section></section><p id=host></p>";
  const shadow = byId("host").attachShadow({ mode: "open" });
  shadow.innerHTML = "<form id=f1><i></i></form><b></b>";
  const detached = document.createElement("div");
  detached.innerHTML = "<form><u></u></form>";
  const other = document.implementation.createHTMLDocument("");
  const places = [
    ...document.body.querySelectorAll("form, div, section"),
    ...shadow.querySelectorAll("form, i, b"),
    detached,
    detached.firstChild,
    other.body,
  ];
  const all: Any[] = [];
  const add = () => {
    const el = document.createElement("input");
    el.type = pick(["radio", "radio", "radio", "checkbox"]);
    el.name = pick(["a", "a", "b", ""]);
    el.required = random(5) === 0;
    el.defaultChecked = random(5) === 0;
    all.push(el);
    pick(places).append(el);
  };
  const edits: ((el: Any) => void)[] = [
    add,
    (el) => el.remove(),
    (el) => pick(places).append(el),
    (el) => el.toggleAttribute("required"),
    (el) => el.toggleAttribute("disabled"),
    (el) => el.toggleAttribute("checked"),
    (el) => el.setAttribute("name", pick(["a", "b", ""])),
    (el) => el.removeAttribute("name"),
    (el) => (el.type = pick(["radio", "radio", "checkbox"])),
    (el) => (el.checked = !el.checked),
    (el) => el.setAttribute("form", pick(["f1", "f2", "none"])),
    (el) => el.removeAttribute("form"),
    (el) => {
      el.dataset.error = pick(["x", ""]);
      el.setCustomValidity(el.dataset.error);
    },
    (el) => {
      const clone = el.cloneNode(true);
      clone.dataset.error = "";
      all.push(clone);
      pick(places).append(clone);
    },
  ];
  for (let i = 0; i < 8; i++) add();
  return { all, edit: () => pick(edits)(pick(all)), radios: () => all.filter((el) => el.type === "radio") };
}

test("random edits: every radio reports what the spec text says of its group", () => {
  let reads = 0;
  let missingReads = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const { all, edit, radios } = randomRadios(seed);
    for (let step = 0; step < 30; step++) {
      edit();
      const expected = radios().map((el) => specState(el, all));
      expect(radios().map(actualState), `seed ${seed}, step ${step}`).toEqual(expected);
      reads += expected.length;
      missingReads += expected.filter((s) => s.valueMissing).length;
    }
  }
  expect(missingReads).toBeGreaterThan(reads / 20);
});
