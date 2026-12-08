import type { NodeImpl } from './NodeImpl.ts';

/**
 * Lazily created per-node cache hung on `NodeImpl.cache`. One class with every field
 * declared up front keeps the slot monomorphic. Subsystems add their fields HERE (in the
 * constructor, with a comment naming the owner) instead of attaching ad-hoc properties.
 *
 * Validity: each subsystem stamps its entries with the document version it computed them
 * at (`Document._version`, bumped by every tree/attribute/character-data mutation) and/or
 * the style version (`Document._styleVersion`, bumped by stylesheet changes), and treats a
 * mismatched stamp as a miss. Never hold strong references to other nodes' wrappers here
 * beyond what the DOM tree already holds.
 */
export class NodeCache {
  // --- @ctrl/dom/aria ---
  /** `Document._version` at which `role` was computed. */
  declare roleVersion: number;
  /** Testing Library's implicit role (aria/src/role.ts implicitRole), "" for none. */
  declare role: string;
  /** `Document._version` at which `name` was computed. */
  declare nameVersion: number;
  /** Accessible name. */
  declare name: string;

  // --- css (computed style) ---
  /** `Document._version` less its benign bumps (css/style-deps.ts) at which `style` was computed. */
  declare styleVersion: number;
  /** `Document._styleVersion` at which `style` was computed. */
  declare styleSheetVersion: number;
  /** Opaque computed-style record owned by src/css. */
  declare style: object | null;
  /** The live `getComputedStyle()` declaration for the element (src/css/computed.ts); never stale. */
  declare computedStyle: object | null;
  /** `Document._version` / `_styleVersion` at which `el` and all ancestors were proven `visibility: visible`. */
  declare fastVisVersion: number;
  declare fastVisStyleVersion: number;
  /** `Document._version` / `_styleVersion` at which `el` and all ancestors were proven `pointer-events: auto`. */
  declare fastPeVersion: number;
  declare fastPeStyleVersion: number;

  // --- @ctrl/dom/aria (appended by the aria agent) ---
  /** `Document._styleVersion` at which `name` was computed (paired with `nameVersion`). */
  declare ariaNameStyleVersion: number;
  /** `Document._version` at which `ariaHiddenBits` was computed. */
  declare ariaHiddenVersion: number;
  /** `Document._styleVersion` at which `ariaHiddenBits` was computed. */
  declare ariaHiddenStyleVersion: number;
  /** Accessibility-tree exclusion bits owned by packages/aria/src/hidden.ts. */
  declare ariaHiddenBits: number;

  constructor() {
    this.roleVersion = -1;
    this.role = '';
    this.nameVersion = -1;
    this.name = '';
    this.styleVersion = -1;
    this.styleSheetVersion = -1;
    this.style = null;
    this.computedStyle = null;
    this.fastVisVersion = -1;
    this.fastVisStyleVersion = -1;
    this.fastPeVersion = -1;
    this.fastPeStyleVersion = -1;
    this.ariaNameStyleVersion = -1;
    this.ariaHiddenVersion = -1;
    this.ariaHiddenStyleVersion = -1;
    this.ariaHiddenBits = 0;
  }
}

export function nodeCache(impl: NodeImpl): NodeCache {
  let c = impl.cache as NodeCache | null;
  if (c === null) impl.cache = c = new NodeCache();
  return c;
}
