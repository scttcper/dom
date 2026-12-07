// NodeImpl-level API for @ctrl/dom/testing-library and @ctrl/dom/jest-dom hot paths.
// Not for end users: no stability guarantees.
//
// Typical `*ByRole` loop (see packages/testing-library):
//   const matchesRole = tlRoleMatcher(role, queryFallbacks);
//   for (let n = root.first; n !== null; n = nextInTree(n, root)) {
//     if (n.type !== ELEMENT_NODE) continue;
//     if (!matchesRole(n)) continue;
//     if (!hidden && isInaccessibleImpl(n)) continue;
//     if (name !== undefined && !matches(computeAccessibleNameImpl(n, undefined, 5), ...)) continue;
//   }

export {
  implicitRole,
  implicitRoleJestDom,
  getImplicitRoles,
  roleAttribute,
  tlRole,
  daaGetRole,
  daaExplicitRole,
  daaImplicitRole,
  anyTag,
  type Flavor,
} from "./role.ts";
export {
  computeAccessibleNameImpl,
  computeAccessibleDescriptionImpl,
  computeTextAlternativeImpl,
  fastVisibleLeafNameImpl,
  directAriaLabel,
  withStyleOverride,
} from "./accname.ts";
export { isInaccessibleImpl, isSubtreeInaccessibleImpl, isInaccessibleWithStyle } from "./hidden.ts";
export { getRolesImpl } from "./roles-list.ts";
export {
  computeAriaSelected,
  computeAriaBusy,
  computeAriaChecked,
  computeAriaPressed,
  computeAriaCurrent,
  computeAriaExpanded,
  computeHeadingLevel,
  computeAriaValueNow,
  computeAriaValueMax,
  computeAriaValueMin,
  computeAriaValueText,
  ariaCheckedState,
  ariaPressedState,
  isDisabledImpl,
} from "./states.ts";
export { labelsOf, labelMapForTree, inputType, isLabelable } from "./forms.ts";
export { isDisplayNone, isVisibilityHidden, isDisplayInline } from "./style.ts";
export { implOf, queryIdRefs } from "./tree.ts";

import { attr, ELEMENT_NODE, F_ROLE_ATTR, tagId, type NodeImpl } from "@ctrl/dom/internal";
import { ROLE_TAGS } from "./data/aria-query.generated.ts";
import { implicitRole, roleAttribute, anyTag } from "./role.ts";

// Index only the requested roles. Most elements can be accepted or skipped by tag alone.
// Conditional tags (e.g. input) need the full implicit-role check.
const FIXED = 1;
const CONDITIONAL = 2;
const tagsByRole = new Map<string, number[]>();
const noTags: number[] = [];

function implicitRoleTags(role: string): number[] {
  const cached = tagsByRole.get(role);
  if (cached !== undefined) return cached;
  const names = ROLE_TAGS.get(role);
  if (names === undefined) return noTags;
  const tags: number[] = [];
  const [fixed, conditional] = names;
  for (const name of fixed) tags[tagId(name)] = FIXED;
  for (const name of conditional) tags[tagId(name)] = CONDITIONAL;
  tagsByRole.set(role, tags);
  return tags;
}

/**
 * Whether any element can have `role`. Upstream filters the elements matching
 * `*[role~="${role}"]` or the tag of an element with that implicit role, and `~=` matches nothing
 * for a value that is empty or contains whitespace
 * (https://drafts.csswg.org/selectors-4/#attribute-representation), so a query for "", " button"
 * or "button link" finds nothing, whatever the `role` attributes say.
 * https://github.com/testing-library/dom-testing-library/blob/v10.4.1/src/queries/role.ts (makeRoleSelector)
 */
function isRoleToken(role: string): boolean {
  // Upstream compares with ===, so a role that is not a string (a RegExp, undefined) equals none.
  if (typeof role !== "string") return false;
  const len = role.length;
  for (let i = 0; i < len; i++) {
    const c = role.charCodeAt(i);
    // https://infra.spec.whatwg.org/#ascii-whitespace
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d) return false;
  }
  return len !== 0;
}

const never = (): boolean => false;

/** Resolve the tag table once for a query over element descendants. */
export function tlRoleMatcher(role: string, queryFallbacks: boolean): (impl: NodeImpl) => boolean {
  if (!isRoleToken(role)) return never;
  const tags = implicitRoleTags(role);
  if (tags.length === 0) {
    // Purely explicit role (e.g. menuitem, tab, tabpanel, switch, treeitem, alert, tooltip):
    // elements without a `role` attribute skip in a single bit check.
    if (!queryFallbacks) {
      const len = role.length;
      return (impl) => {
        if ((impl.flags & F_ROLE_ATTR) === 0) return false;
        const value = attr(impl, "role");
        if (value === null) return false;
        return value === role || (value.length > len && value.charCodeAt(len) === 0x20 && value.startsWith(role));
      };
    }
    return (impl) => {
      if ((impl.flags & F_ROLE_ATTR) === 0) return false;
      const value = attr(impl, "role");
      return value !== null && explicitRoleMatches(value, role, true);
    };
  }
  if (!queryFallbacks) {
    const len = role.length;
    return (impl) => {
      if ((impl.flags & F_ROLE_ATTR) !== 0) {
        const value = attr(impl, "role");
        if (value !== null) {
          return value === role || (value.length > len && value.charCodeAt(len) === 0x20 && value.startsWith(role));
        }
      }
      const match = tags[impl.tag !== 0 ? impl.tag : tagId(impl.name)];
      return match === FIXED || (match === CONDITIONAL && implicitRole(impl) === role);
    };
  }
  return (impl) => matchesElementRole(impl, role, true, tags);
}

/**
 * Testing Library's role filter for one element: with a `role` attribute, its first " "-token
 * (or any non-empty token with `queryFallbacks`) must equal `role`; otherwise the implicit
 * role must.
 */
export function tlRoleMatches(impl: NodeImpl, role: string, queryFallbacks: boolean): boolean {
  if (impl.type !== ELEMENT_NODE || !isRoleToken(role)) return false;
  return matchesElementRole(impl, role, queryFallbacks, implicitRoleTags(role));
}

function matchesElementRole(impl: NodeImpl, role: string, queryFallbacks: boolean, tags: number[]): boolean {
  const value = roleAttribute(impl);
  if (value !== null) return explicitRoleMatches(value, role, queryFallbacks);
  const match = tags[anyTag(impl)];
  return match === FIXED || (match === CONDITIONAL && implicitRole(impl) === role);
}

function explicitRoleMatches(value: string, role: string, queryFallbacks: boolean): boolean {
  if (!queryFallbacks) {
    const len = role.length;
    return value === role || (value.length > len && value.charCodeAt(len) === 0x20 && value.startsWith(role));
  }
  let start = 0;
  const len = value.length;
  while (start <= len) {
    let end = value.indexOf(" ", start);
    if (end === -1) end = len;
    if (end > start && end - start === role.length && value.startsWith(role, start)) return true;
    start = end + 1;
  }
  return false;
}
