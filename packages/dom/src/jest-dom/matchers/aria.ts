// Ports of @testing-library/jest-dom@7.0.1:
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-role.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-accessible-name.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-accessible-description.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-accessible-errormessage.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-description.js
// https://github.com/testing-library/jest-dom/blob/v7.0.1/src/to-have-errormessage.js

import { implicitRoleJestDom, roleAttribute } from "@ctrl/dom/aria/internal";
import { computeAccessibleDescription, computeAccessibleName } from "../aria.ts";
import { ELEMENT_ROLE_RUNS } from "../element-roles.generated.ts";
import {
  checkHtmlElement,
  deprecate,
  getMessage,
  matcherHint,
  normalize,
  type DOMNode,
  type MatcherContext,
  type MatcherFn,
  type MatcherResult,
} from "../utils.ts";
import { $impl, HTML_NS, type NodeImpl } from "@ctrl/dom/internal";

// --- toHaveRole -------------------------------------------------------------------------
//
// Upstream builds ~112 CSS selectors from aria-query's elementRoles and calls
// `element.matches(selector)` on each until one matches. @ctrl/dom elements use @ctrl/dom/aria's
// `getImplicitAriaRolesJestDom` (the same rules over NodeImpl). Foreign elements (jsdom, in
// oracle runs) use elementRoles(): that same list precompiled from aria-query@5.3.2
// (scripts/gen-element-roles.ts) and evaluated with attribute reads.

/** Attribute values HTML says selectors compare ASCII case-insensitively (https://html.spec.whatwg.org/#case-sensitivity-of-selectors). */
function valueEquals(element: DOMNode, attribute: string, actual: string, expected: string): boolean {
  if (actual === expected) return true;
  if ((attribute === "type" || attribute === "scope") && element.namespaceURI === HTML_NS) {
    return actual.toLowerCase() === expected;
  }
  return false;
}

/** [localName, [[attribute, "=value" | "+" (present) | "-" (absent)], ...], requiresTypeText, roles] */
type ElementRoleEntry = [string, Array<[string, string]>, boolean, string[]];

let elementRoleList: ElementRoleEntry[] | null = null;

/** ELEMENT_ROLE_RUNS expanded, on first use. */
function elementRoles(): ElementRoleEntry[] {
  if (elementRoleList !== null) return elementRoleList;
  elementRoleList = [];
  for (const run of ELEMENT_ROLE_RUNS) {
    const [role, ...entries] = run.split(" ");
    for (const entry of entries) {
      const typeText = entry.endsWith("{text}");
      const [name, ...attrs] = (typeText ? entry.slice(0, -6) : entry).split("[");
      const parsed = attrs.map((a): [string, string] => {
        const eq = a.indexOf("=");
        if (a[0] === "!") return [a.slice(1, -1), "-"];
        return eq === -1 ? [a.slice(0, -1), "+"] : [a.slice(0, eq), a.slice(eq, -1)];
      });
      elementRoleList.push([name, parsed, typeText, [role]]);
    }
  }
  return elementRoleList;
}

function getImplicitAriaRoles(element: DOMNode): string[] {
  const localName: string = element.localName;
  const list = elementRoles();
  for (let i = 0; i < list.length; i++) {
    const [name, attrs, typeText, roles] = list[i];
    if (name !== localName) continue;
    if (typeText && element.type !== "text") continue;
    let ok = true;
    for (let j = 0; j < attrs.length && ok; j++) {
      const [attribute, kind] = attrs[j];
      const value: string | null = element.getAttribute(attribute);
      if (kind === "-") ok = value === null;
      else if (kind === "+") ok = value !== null;
      else ok = value !== null && valueEquals(element, attribute, value, kind.slice(1));
    }
    if (ok) return [...roles];
  }
  return []; // this does not get reached in practice, since elements have at least a 'generic' role
}

/** `value.split(" ").filter(Boolean).some((token) => token === target)` without the arrays. */
function hasSpaceToken(value: string, target: unknown): boolean {
  // Upstream compares with ===: only a string equals a token, and a token is never empty.
  if (typeof target !== "string" || target === "") return false;
  // No whole-value shortcut: role="switch button" has the tokens "switch" and "button", not itself.
  const tLen = target.length;
  let start = 0;
  const len = value.length;
  while (start < len) {
    let end = value.indexOf(" ", start);
    if (end === -1) end = len;
    if (end - start === tLen && value.startsWith(target, start)) return true;
    start = end + 1;
  }
  return false;
}

function getExplicitOrImplicitRoles(htmlElement: DOMNode): string[] {
  const roleValue: string | null = htmlElement.getAttribute("role");
  if (roleValue !== null) {
    // Handle fallback roles, such as role="switch button"
    return roleValue.split(" ").filter(Boolean);
  }
  return getImplicitAriaRoles(htmlElement);
}

export function toHaveRole(this: MatcherContext, htmlElement: DOMNode, expectedRole: string): MatcherResult {
  checkHtmlElement(htmlElement, toHaveRole, this);

  // Ours: on @ctrl/dom the roles stay two strings until a message needs the list upstream builds
  // first. The message prints the roles the assertion saw, not the element's roles by then.
  const impl: NodeImpl | undefined = htmlElement[$impl];
  let pass: boolean;
  let explicit: string | null = null;
  let implicit = "";
  let foreignRoles: string[] | null = null;
  if (impl !== undefined) {
    explicit = roleAttribute(impl);
    if (explicit !== null) {
      pass = hasSpaceToken(explicit, expectedRole);
    } else {
      implicit = implicitRoleJestDom(impl);
      pass = implicit !== "" && implicit === expectedRole;
    }
  } else {
    foreignRoles = getExplicitOrImplicitRoles(htmlElement);
    pass = foreignRoles.some((el) => el === expectedRole);
  }

  return {
    pass,

    message: () => {
      const to = this.isNot ? "not to" : "to";
      const actualRoles =
        foreignRoles ?? (explicit !== null ? explicit.split(" ").filter(Boolean) : implicit === "" ? [] : [implicit]);
      return getMessage(
        this,
        matcherHint(this, toHaveRole.name, ""),
        `Expected element ${to} have role`,
        expectedRole,
        "Received",
        actualRoles.join(", "),
      );
    },
  };
}

// --- toHaveAccessibleName / toHaveAccessibleDescription ---------------------------------

/** Whether `actual` is the expected text, matches the expected RegExp or, with none given, is not empty. */
function textMatches(context: MatcherContext, actual: string, hasExpected: boolean, expected: unknown): boolean {
  if (!hasExpected) return actual !== "";
  return expected instanceof RegExp ? expected.test(actual) : context.equals(actual, expected);
}

function checkAccessibleText(
  context: MatcherContext,
  matcherFn: MatcherFn,
  actual: string,
  kind: "name" | "description",
  hasExpected: boolean,
  expected: unknown,
): MatcherResult {
  return {
    pass: textMatches(context, actual, hasExpected, expected),
    message: () => {
      const to = context.isNot ? "not to" : "to";
      return getMessage(
        context,
        matcherHint(context, matcherFn.name, ""),
        `Expected element ${to} have accessible ${kind}`,
        expected,
        "Received",
        actual,
      );
    },
  };
}

export function toHaveAccessibleName(
  this: MatcherContext,
  htmlElement: DOMNode,
  expectedAccessibleName?: unknown,
): MatcherResult {
  checkHtmlElement(htmlElement, toHaveAccessibleName, this);
  return checkAccessibleText(
    this,
    toHaveAccessibleName,
    computeAccessibleName(htmlElement),
    "name",
    arguments.length > 1,
    expectedAccessibleName,
  );
}

export function toHaveAccessibleDescription(
  this: MatcherContext,
  htmlElement: DOMNode,
  expectedAccessibleDescription?: unknown,
): MatcherResult {
  checkHtmlElement(htmlElement, toHaveAccessibleDescription, this);
  return checkAccessibleText(
    this,
    toHaveAccessibleDescription,
    computeAccessibleDescription(htmlElement),
    "description",
    arguments.length > 1,
    expectedAccessibleDescription,
  );
}

// --- toHaveAccessibleErrorMessage -------------------------------------------------------

function isMarkedInvalid(htmlElement: DOMNode): boolean {
  return htmlElement.hasAttribute("aria-invalid") && htmlElement.getAttribute("aria-invalid") !== "false";
}

// See `aria-errormessage` spec at https://www.w3.org/TR/wai-aria-1.2/#aria-errormessage
export function toHaveAccessibleErrorMessage(
  this: MatcherContext,
  htmlElement: DOMNode,
  expectedAccessibleErrorMessage?: unknown,
): MatcherResult {
  checkHtmlElement(htmlElement, toHaveAccessibleErrorMessage, this);
  const to = this.isNot ? "not to" : "to";

  // Enforce Valid Id
  const errormessageId: string | null = htmlElement.getAttribute("aria-errormessage");
  if (errormessageId !== null && /\s/.test(errormessageId)) {
    return {
      pass: false,
      message: () => {
        return getMessage(
          this,
          matcherHint(this, "toHaveAccessibleErrorMessage"),
          "Expected element's `aria-errormessage` attribute to be empty or a single, valid ID",
          "",
          "Received",
          `aria-errormessage="${errormessageId}"`,
        );
      },
    };
  }

  // See `aria-invalid` spec at https://www.w3.org/TR/wai-aria-1.2/#aria-invalid
  // Enforce Valid `aria-invalid` Attribute
  if (!isMarkedInvalid(htmlElement)) {
    return {
      pass: false,
      message: () => {
        return getMessage(
          this,
          matcherHint(this, "toHaveAccessibleErrorMessage"),
          "Expected element to be marked as invalid with attribute",
          'aria-invalid="true"',
          "Received",
          // (sic) upstream omits the closing quote here
          htmlElement.hasAttribute("aria-invalid") ? `aria-invalid="${htmlElement.getAttribute("aria-invalid")}` : null,
        );
      },
    };
  }

  const error = normalize(htmlElement.ownerDocument.getElementById(errormessageId)?.textContent ?? "");

  return {
    pass: textMatches(this, error, expectedAccessibleErrorMessage !== undefined, expectedAccessibleErrorMessage),

    message: () => {
      return getMessage(
        this,
        matcherHint(this, "toHaveAccessibleErrorMessage"),
        `Expected element ${to} have accessible error message`,
        expectedAccessibleErrorMessage ?? "",
        "Received",
        error,
      );
    },
  };
}

// --- deprecated: toHaveDescription / toHaveErrorMessage ---------------------------------

function textOfIdRefs(htmlElement: DOMNode, attribute: string): string {
  const raw: string = htmlElement.getAttribute(attribute) || "";
  const ids = raw.split(/\s+/).filter(Boolean);
  if (ids.length === 0) return "";
  const document = htmlElement.ownerDocument;
  const els = ids.map((id) => document.getElementById(id)).filter(Boolean);
  return normalize(els.map((el) => el.textContent).join(" "));
}

function idRefTextResult(
  context: MatcherContext,
  matcherName: string,
  kind: string,
  actual: string,
  checkWith: unknown,
): MatcherResult {
  return {
    pass: textMatches(context, actual, checkWith !== undefined, checkWith),
    message: () =>
      getMessage(
        context,
        matcherHint(context, matcherName, ""),
        `Expected the element ${context.isNot ? "not to" : "to"} have ${kind}`,
        context.utils.printExpected(checkWith),
        "Received",
        context.utils.printReceived(actual),
      ),
  };
}

// See algorithm: https://www.w3.org/TR/accname-1.1/#mapping_additional_nd_description
export function toHaveDescription(this: MatcherContext, htmlElement: DOMNode, checkWith?: unknown): MatcherResult {
  deprecate("toHaveDescription", "Please use toHaveAccessibleDescription.");
  checkHtmlElement(htmlElement, toHaveDescription, this);

  const description = textOfIdRefs(htmlElement, "aria-describedby");
  return idRefTextResult(this, "toHaveDescription", "description", description, checkWith);
}

// See aria-errormessage spec https://www.w3.org/TR/wai-aria-1.2/#aria-errormessage
export function toHaveErrorMessage(this: MatcherContext, htmlElement: DOMNode, checkWith?: unknown): MatcherResult {
  deprecate("toHaveErrorMessage", "Please use toHaveAccessibleErrorMessage.");
  checkHtmlElement(htmlElement, toHaveErrorMessage, this);

  if (!isMarkedInvalid(htmlElement)) {
    return {
      pass: false,
      message: () => {
        return getMessage(
          this,
          matcherHint(this, "toHaveErrorMessage", ""),
          "Expected the element to have invalid state indicated by",
          'aria-invalid="true"',
          "Received",
          htmlElement.hasAttribute("aria-invalid")
            ? `aria-invalid="${htmlElement.getAttribute("aria-invalid")}"`
            : this.utils.printReceived(""),
        );
      },
    };
  }

  const errorMessage = textOfIdRefs(htmlElement, "aria-errormessage");
  return idRefTextResult(this, "toHaveErrorMessage", "error message", errorMessage, checkWith);
}
