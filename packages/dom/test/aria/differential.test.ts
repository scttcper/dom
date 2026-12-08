/**
 * Differential tests: @ctrl/dom/aria on @ctrl/dom vs the upstream stack on jsdom.
 *
 * Oracle (exact versions the drop-in targets resolve):
 *   - @testing-library/dom@10.4.2 role-helpers (getImplicitAriaRoles, isInaccessible,
 *     getRoles, computeAria*) on aria-query@5.3.0
 *   - dom-accessibility-api@0.5.16 (Testing Library) and 0.6.3 (jest-dom 7)
 *   - jest-dom@7's getImplicitAriaRoles variant
 *
 * Specs exercised:
 *   https://www.w3.org/TR/html-aam-1.0/#html-element-role-mappings (implicit roles)
 *   https://w3c.github.io/aria/#document-handling_author-errors_roles (explicit roles)
 *   https://w3c.github.io/accname/#computation-steps (names / descriptions)
 *   https://www.w3.org/TR/wai-aria-1.2/#tree_exclusion (hidden)
 *   https://www.w3.org/TR/wai-aria-1.2/#state_prop_def (states)
 *   https://w3c.github.io/core-aam/#mapping_state-property (state mappings)
 *
 * Every element of every fixture (test/fixtures.ts) is evaluated by both stacks; any
 * difference fails with a per-element diff.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";
import { currentWindowOrNull, type Element } from "@ctrl/dom";
import * as ctrlDom from "@ctrl/dom/aria";
import { comboFixtures, fixtures, type Fixture } from "./fixtures.ts";
import { both, jestDomImplicitRoles, loadOracle, withCtrlDom, withJsdom } from "./helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const O = loadOracle();
const jdImplicit = jestDomImplicitRoles(O.ariaQuery);

test("differential probes close both fixture windows", () => {
  const probes = both("<button>Fixture</button>", (_api, doc) => {
    const window = doc.defaultView;
    const listener = vi.fn();
    window.addEventListener("fixture", listener);
    window.dispatchEvent(new window.Event("fixture"));
    expect(listener).toHaveBeenCalledTimes(1);
    return { window, listener };
  });
  expect(probes["ctrl-dom"].window.closed).toBe(true);
  expect(currentWindowOrNull()).toBeNull();
  const { window, listener } = probes.upstream;
  window.dispatchEvent(new window.Event("fixture"));
  expect(listener).toHaveBeenCalledTimes(1);
});

function describeEl(el: any, i: number): string {
  const attrs = Array.from(el.attributes as ArrayLike<{ name: string; value: string }>)
    .map((a) => `${a.name}="${a.value}"`)
    .join(" ");
  return `#${i} <${el.localName}${attrs ? " " + attrs : ""}>`;
}

function rolesIndex(roles: Record<string, any[]>, all: any[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [role, els] of Object.entries(roles)) out[role] = els.map((e) => all.indexOf(e));
  return out;
}

function oracleResults(fx: Fixture) {
  return withJsdom(fx.html, ({ document: doc }) => {
    fx.setup?.(doc);
    const all = [doc.body, ...Array.from(doc.body.querySelectorAll("*"))] as any[];
    const RH = O.roleHelpers;
    const perElement = all.map((el, i) => ({
      el: describeEl(el, i),
      tlImplicit: RH.getImplicitAriaRoles(el),
      jestDomImplicit: jdImplicit(el),
      daa05Role: O.daa05.getRole(el),
      daa06Role: O.daa06.getRole(el),
      name05: O.daa05.computeAccessibleName(el),
      name06: O.daa06.computeAccessibleName(el),
      nameHidden: O.daa05.computeAccessibleName(el, { hidden: true }),
      desc05: O.daa05.computeAccessibleDescription(el),
      desc06: O.daa06.computeAccessibleDescription(el),
      tlInaccessible: RH.isInaccessible(el),
      daaInaccessible: O.daa05.isInaccessible(el),
      daaSubtreeInaccessible: O.daa05.isSubtreeInaccessible(el),
      disabled06: O.daa06.isDisabled(el),
      selected: RH.computeAriaSelected(el),
      busy: RH.computeAriaBusy(el),
      checked: RH.computeAriaChecked(el),
      pressed: RH.computeAriaPressed(el),
      current: RH.computeAriaCurrent(el),
      expanded: RH.computeAriaExpanded(el),
      level: RH.computeHeadingLevel(el),
      valueNow: RH.computeAriaValueNow(el),
      valueMax: RH.computeAriaValueMax(el),
      valueMin: RH.computeAriaValueMin(el),
      valueText: RH.computeAriaValueText(el),
    }));
    return {
      structure: all.map((el) => el.localName),
      perElement,
      roles: rolesIndex(RH.getRoles(doc.body), all),
      rolesHidden: rolesIndex(RH.getRoles(doc.body, { hidden: true }), all),
    };
  });
}

function ctrlDomResults(fx: Fixture) {
  return withCtrlDom(fx.html, ({ document: doc }) => {
    fx.setup?.(doc);
    const body = doc.body!;
    const all = [body, ...Array.from(body.querySelectorAll("*"))] as Element[];
    const perElement = all.map((el, i) => ({
      el: describeEl(el, i),
      tlImplicit: ctrlDom.getImplicitAriaRoles(el),
      jestDomImplicit: ctrlDom.getImplicitAriaRolesJestDom(el),
      daa05Role: ctrlDom.getRole(el),
      daa06Role: ctrlDom.daa06.getRole(el),
      name05: ctrlDom.computeAccessibleName(el),
      name06: ctrlDom.daa06.computeAccessibleName(el),
      nameHidden: ctrlDom.computeAccessibleName(el, { hidden: true }),
      desc05: ctrlDom.computeAccessibleDescription(el),
      desc06: ctrlDom.daa06.computeAccessibleDescription(el),
      tlInaccessible: ctrlDom.isInaccessible(el),
      daaInaccessible: ctrlDom.isInaccessible(el),
      daaSubtreeInaccessible: ctrlDom.isSubtreeInaccessible(el),
      disabled06: ctrlDom.isDisabled(el),
      selected: ctrlDom.computeAriaSelected(el),
      busy: ctrlDom.computeAriaBusy(el),
      checked: ctrlDom.computeAriaChecked(el),
      pressed: ctrlDom.computeAriaPressed(el),
      current: ctrlDom.computeAriaCurrent(el),
      expanded: ctrlDom.computeAriaExpanded(el),
      level: ctrlDom.computeHeadingLevel(el),
      valueNow: ctrlDom.computeAriaValueNow(el),
      valueMax: ctrlDom.computeAriaValueMax(el),
      valueMin: ctrlDom.computeAriaValueMin(el),
      valueText: ctrlDom.computeAriaValueText(el),
    }));
    return {
      structure: all.map((el) => el.localName),
      perElement,
      roles: rolesIndex(ctrlDom.getRoles(body), all),
      rolesHidden: rolesIndex(ctrlDom.getRoles(body, { hidden: true }), all),
    };
  });
}

/**
 * Where jsdom 31's computed styles differ from the spec rendering rules @ctrl/dom follows, the
 * upstream stack answers differently on it. Each entry: fixture, element, field, jsdom's answer,
 * ours, and why. The test asserts both, so a jsdom fix (or a change of ours) shows up here.
 */
const JSDOM_DIFFERENCES: { fixture: string; el: string; field: string; jsdom: unknown; ours: unknown; why: string }[] =
  [];

const SVG_TITLE =
  "SVG's UA stylesheet makes title and desc display: none !important (https://svgwg.org/svg2-draft/styling.html#UAStyleSheet); jsdom 31 renders it";
const INLINE_BLOCK_CONTROLS =
  "textarea, meter and progress render as inline-block boxes (https://html.spec.whatwg.org/#the-textarea-element-2, #the-meter-element-2, #the-progress-element-2), so accname separates them with spaces; jsdom 31 leaves them inline";

for (const [fixture, el] of [
  ["form controls with labels", "#73 <title>"],
  ["name from content and child separators", "#65 <title>"],
  ["name from content and child separators", "#66 <desc>"],
]) {
  for (const field of ["tlInaccessible", "daaInaccessible", "daaSubtreeInaccessible"])
    JSDOM_DIFFERENCES.push({ fixture, el, field, jsdom: false, ours: true, why: SVG_TITLE });
}
for (const field of ["name05", "name06", "nameHidden"]) {
  JSDOM_DIFFERENCES.push({
    fixture: "inline-block form controls as name-from-content children (separators)",
    el: '#7 <input type="checkbox" id="s1">',
    field,
    jsdom: "a b cdemfg",
    ours: "a b c d e m f g",
    why: INLINE_BLOCK_CONTROLS,
  });
}

describe("differential: roles, names, descriptions, states, hidden — https://w3c.github.io/accname/ + https://www.w3.org/TR/html-aam-1.0/", () => {
  describe.each([...fixtures, ...comboFixtures])('fixture "$name"', (fx) => {
    const differences = JSDOM_DIFFERENCES.filter((d) => d.fixture === fx.name);
    const overrides = new Map(
      Array.from(
        Map.groupBy(differences, (d) => d.el),
        ([el, cases]) => [el, Object.fromEntries(cases.map(({ field, ours }) => [field, ours]))],
      ),
    );
    let expected: ReturnType<typeof oracleResults>;
    let actual: ReturnType<typeof ctrlDomResults>;

    beforeAll(() => {
      expected = oracleResults(fx);
      actual = ctrlDomResults(fx);
    });

    test("matches the upstream stack on jsdom apart from the recorded differences", () => {
      // Both parsers must build the same tree for the comparison to be meaningful.
      expect(actual.structure).toEqual(expected.structure);
      for (const [i, want] of expected.perElement.entries()) {
        expect(actual.perElement[i]).toEqual({ ...want, ...overrides.get(want.el) });
      }
      expect(actual.roles).toEqual(expected.roles);
      expect(actual.rolesHidden).toEqual(expected.rolesHidden);
    });

    for (const { el, field, jsdom, ours, why } of differences) {
      test(`${el} differs from jsdom for ${field}`, () => {
        const want = expected.perElement.find((result) => result.el === el);
        const got = actual.perElement.find((result) => result.el === el);
        expect(want, "jsdom element").toBeDefined();
        expect(got, "ctrl-dom element").toBeDefined();
        expect([field, (want as Record<string, unknown>)[field]], why).toEqual([field, jsdom]);
        expect([field, (got as Record<string, unknown>)[field]], why).toEqual([field, ours]);
      });
    }
  });
});

describe("differential: aria-query data surface — https://www.w3.org/TR/wai-aria-1.2/#role_definitions", () => {
  test("roles map equals aria-query@5.3.0 (keys, props, superClass, ...)", () => {
    expect(ctrlDom.roles.keys()).toEqual(O.ariaQuery.roles.keys());
    for (const key of O.ariaQuery.roles.keys()) {
      expect(ctrlDom.roles.get(key)).toEqual(O.ariaQuery.roles.get(key));
    }
    expect(ctrlDom.roles.get("nope")).toBeUndefined();
    expect(ctrlDom.roles.has("button")).toBe(true);
  });

  test("elementRoles / roleElements equal aria-query@5.3.0", () => {
    expect(ctrlDom.elementRoles.entries()).toEqual(
      O.ariaQuery.elementRoles.entries().map(([k, v]: any) => [k, [...v]]),
    );
    for (const [concept] of O.ariaQuery.elementRoles.entries()) {
      expect(ctrlDom.elementRoles.get(concept)).toEqual([...O.ariaQuery.elementRoles.get(concept)]);
    }
    for (const role of O.ariaQuery.roleElements.keys()) {
      expect(ctrlDom.roleElements.get(role)).toEqual([...O.ariaQuery.roleElements.get(role)]);
    }
  });

  // The maps are rebuilt at load from a compact encoding (scripts/gen-aria-query-data.cjs), so pin
  // what toEqual does not: entry order, key order inside every value, and the aria/dom maps.
  const serializeIterable = (values: Iterable<unknown>) => JSON.stringify([...values]);
  test.each([
    ["roles", JSON.stringify],
    ["elementRoles", serializeIterable],
    ["roleElements", serializeIterable],
    ["aria", JSON.stringify],
    ["dom", JSON.stringify],
  ] as const)("%s entries serialize exactly as aria-query@5.3.0's, in order", (name, serializeValue) => {
    const entries = (map: any): [string, string][] =>
      map.entries().map(([key, value]: any) => [JSON.stringify(key), serializeValue(value)]);
    expect(entries(ctrlDom[name])).toEqual(entries(O.ariaQuery[name]));
  });

  test("aria and dom lookups equal aria-query@5.3.0 (get, has)", () => {
    for (const name of ["aria", "dom"] as const) {
      for (const key of O.ariaQuery[name].keys()) {
        expect(JSON.stringify(ctrlDom[name].get(key)), `${name}.get(${key})`).toBe(
          JSON.stringify(O.ariaQuery[name].get(key)),
        );
        expect(ctrlDom[name].has(key)).toBe(true);
      }
      expect(ctrlDom[name].get("nope")).toBeUndefined();
      expect(ctrlDom[name].has("nope")).toBe(false);
    }
  });

  test("role definitions share no more objects than aria-query@5.3.0's (a mutation stays in its role)", () => {
    const distinct = (map: any, field: string): number => {
      const values = map.entries().map(([, def]: any) => def[field]);
      return new Set(values.filter((value: unknown) => typeof value === "object" && value !== null)).size;
    };
    for (const field of Object.keys(O.ariaQuery.roles.get("button"))) {
      expect(distinct(ctrlDom.roles, field), field).toBe(distinct(O.ariaQuery.roles, field));
    }
  });

  test("forEach and iteration follow aria-query's TLookup interface", () => {
    const seen: ReturnType<typeof ctrlDom.roles.entries> = [];
    ctrlDom.roles.forEach((value, key) => seen.push([key, value]));
    expect(seen, "forEach entries").toEqual(O.ariaQuery.roles.entries());
    expect([...ctrlDom.roles], "iterator entries").toEqual([...O.ariaQuery.roles]);
  });
});
