// Port of @testing-library/dom src/role-helpers.js (MIT).
// https://github.com/testing-library/dom-testing-library/blob/main/src/role-helpers.js
//
// Delegates to @ctrl/dom/aria and @ctrl/dom/aria/internal, wiring in prettyDOM and
// testing-library's computedStyleSupportsPseudoElements config.

import type { NodeImpl } from "@ctrl/dom/internal";
import {
  getRoles as ariaGetRoles,
  isInaccessible as ariaIsInaccessible,
  prettyRoles as ariaPrettyRoles,
} from "@ctrl/dom/aria";
import {
  computeAriaBusy,
  computeAriaChecked,
  computeAriaCurrent,
  computeAriaExpanded,
  computeAriaPressed,
  computeAriaSelected,
  computeAriaValueMax,
  computeAriaValueMin,
  computeAriaValueNow,
  computeAriaValueText,
  computeHeadingLevel as computeHeadingLevelImpl,
  isInaccessibleImpl,
} from "@ctrl/dom/aria/internal";
import { aria, styleOverride } from "./aria.ts";
import { prettyDOM } from "./pretty-dom.ts";
import { getConfig } from "./config.ts";
import { implOf } from "./helpers.ts";

export {
  computeAriaBusy,
  computeAriaChecked,
  computeAriaCurrent,
  computeAriaExpanded,
  computeAriaPressed,
  computeAriaSelected,
  computeAriaValueMax,
  computeAriaValueMin,
  computeAriaValueNow,
  computeAriaValueText,
  computeHeadingLevelImpl,
  isInaccessibleImpl,
};

/**
 * `isInaccessible(element)` for one-off callers (suggestions): honors a user-replaced
 * `window.getComputedStyle` like upstream, at the cost of one check per call.
 */
export function isInaccessibleChecked(element: NodeImpl): boolean {
  const gcs = styleOverride(element);
  return gcs === null ? aria.isInaccessible(element) : aria.isInaccessibleWithStyle(element, gcs, null);
}

export function isInaccessible(
  element: any,
  { isSubtreeInaccessible }: { isSubtreeInaccessible?: (element: any) => boolean } = {},
): boolean {
  return ariaIsInaccessible(element, isSubtreeInaccessible === undefined ? undefined : { isSubtreeInaccessible });
}

/** Explicit role token or implicit role, as `getRoles` groups them ("" for `role=""`). */
export function getImplicitAriaRolesImpl(el: NodeImpl): string[] {
  const role = aria.implicitRole(el);
  return role === null ? [] : [role];
}

export function getImplicitAriaRoles(currentNode: any): string[] {
  return getImplicitAriaRolesImpl(implOf(currentNode));
}

export function getRoles(container: any, { hidden = false }: { hidden?: boolean } = {}): Record<string, any[]> {
  return ariaGetRoles(container, { hidden });
}

// Always HTML, also under CTRL_DOM_DEBUG (a shallow clone has no accessible content to snapshot).
const PRETTY = { format: "pretty" } as const;
const formatShallow = (el: any) => prettyDOM(el, undefined, PRETTY);

export function prettyRoles(
  dom: any,
  { hidden, includeDescription }: { hidden?: boolean; includeDescription?: boolean },
): string {
  return ariaPrettyRoles(
    dom,
    {
      hidden,
      includeDescription,
      computedStyleSupportsPseudoElements: getConfig().computedStyleSupportsPseudoElements,
    },
    formatShallow,
  );
}

export const logRoles = (dom: any, { hidden = false }: { hidden?: boolean } = {}): void =>
  console.log(prettyRoles(dom, { hidden }));
