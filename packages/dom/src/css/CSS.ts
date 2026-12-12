// The CSS namespace.
// https://drafts.csswg.org/cssom/#namespacedef-css
// https://drafts.csswg.org/css-conditional-3/#the-css-namespace
// https://drafts.css-houdini.org/css-properties-values-api/#the-registerproperty-function

import { evaluateSupportsCondition, supportsDeclaration } from "./supports.ts";
import { argumentsRequired } from "../webidl-runtime.ts";
import { firstIdentifierEscape, serializeIdentifierFrom } from "../selectors/serialize.ts";
import { currentWindowOrNull } from "../window/current.ts";
import type { Window } from "../window/Window.ts";
import { docCSS } from "./stylesheets.ts";

// Filter menus repeatedly escape the same option keys on each keystroke. Keep
// short, changed results for this window only, so closing a test environment
// releases its keys (including slices of longer strings).
const escapedKeys = new WeakMap<Window, Map<string, string>>();

/** https://drafts.csswg.org/cssom/#serialize-an-identifier */
export function escape(ident: string): string {
  if (arguments.length === 0) argumentsRequired("escape", "CSS", 1, 0);
  const key = String(ident);
  const first = firstIdentifierEscape(key);
  if (first === key.length) return key;
  if (key.length < 2 || key.length > 64) return serializeIdentifierFrom(key, first);
  const win = currentWindowOrNull();
  if (win === null) return serializeIdentifierFrom(key, first);
  let cache = escapedKeys.get(win);
  const hit = cache?.get(key);
  if (hit !== undefined) return hit;
  const result = serializeIdentifierFrom(key, first);
  if (cache === undefined) escapedKeys.set(win, (cache = new Map()));
  // Keep the first working set. Clearing and refilling on unique keys creates
  // more garbage than escaping them directly.
  if (cache.size < 256) cache.set(key, result);
  return result;
}

/** https://drafts.csswg.org/css-conditional-3/#dom-css-supports */
export function supports(conditionOrProperty: string, value?: string): boolean {
  if (arguments.length === 0) argumentsRequired("supports", "CSS", 1, 0);
  if (arguments.length >= 2) return supportsDeclaration(String(conditionOrProperty), String(value));
  return evaluateSupportsCondition(String(conditionOrProperty));
}

const detachedRegistered = new Set<string>();

/** https://drafts.css-houdini.org/css-properties-values-api/#dom-css-registerproperty — records the name only. */
export function registerProperty(definition: {
  name: string;
  syntax?: string;
  inherits?: boolean;
  initialValue?: string;
}): void {
  if (definition === null || typeof definition !== "object" || typeof definition.name !== "string") {
    throw new TypeError("Failed to execute 'registerProperty' on 'CSS': required member name is undefined.");
  }
  if (!definition.name.startsWith("--")) {
    throw new DOMException(
      `Failed to execute 'registerProperty' on 'CSS': Custom property names must start with '--'.`,
      "SyntaxError",
    );
  }
  const doc = currentWindowOrNull()?.document ?? null;
  let registered: Set<string>;
  if (doc !== null) {
    const css = docCSS(doc);
    registered = css.registeredProperties ??= new Set();
  } else {
    if (detachedRegistered.size >= 256) detachedRegistered.clear();
    registered = detachedRegistered;
  }
  if (registered.has(definition.name)) {
    throw new DOMException(
      `Failed to execute 'registerProperty' on 'CSS': The name provided has already been registered.`,
      "InvalidModificationError",
    );
  }
  registered.add(definition.name);
}

/**
 * The `CSS` namespace object (https://webidl.spec.whatwg.org/#es-namespaces): an ordinary,
 * extensible object whose operations are writable/enumerable/configurable data properties, so
 * tests can stub them (`CSS.supports = vi.fn()`).
 */
export const CSS: { escape: typeof escape; supports: typeof supports; registerProperty: typeof registerProperty } = {
  escape,
  supports,
  registerProperty,
};
Object.defineProperty(CSS, Symbol.toStringTag, {
  value: "CSS",
  writable: false,
  enumerable: false,
  configurable: true,
});
