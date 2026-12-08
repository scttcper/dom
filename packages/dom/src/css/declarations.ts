// CSS declaration blocks — the storage behind CSSStyleDeclaration, CSSStyleRule.style and
// inline styles, read directly by the cascade (no CSSStyleDeclaration allocation needed).
// https://drafts.csswg.org/cssom/#css-declaration-blocks

import { asciiLowercase } from '../nodes/attributes.ts';
import { parseDeclarationList, type RawDecl } from './parser.ts';
import { canonicalPropertyName, isCustomPropertyName, isSupportedProperty } from './properties.ts';
import {
  containsVar,
  isCSSWideKeyword,
  normalizeCustom,
  normalizeLonghand,
  splitComponents,
  TK_IDENT,
} from './values.ts';
import {
  expandShorthand,
  isExpandedShorthand,
  longhandsOf,
  MULTI_LAYER,
  serializeShorthand,
  shorthandFamily,
  shorthandsContaining,
} from './shorthands.ts';

export class DeclBlock {
  /** Property names (lowercase, or custom property names as written). */
  declare names: string[];
  /** Specified values, already normalized. */
  declare values: string[];
  /** Created on the first !important declaration. Missing indices have normal priority. */
  declare important: boolean[] | null;
  /** Set by put()/removeOne() when they change the block (setProperty's "updated" flag). */
  declare dirty: boolean;
  /**
   * How many leading names are unchanged since the CSSStyleDeclaration last synced its indexed
   * properties (it sets this after syncing): appends keep the prefix, so only new indices are
   * written, and most style writes update a value in place and sync nothing.
   */
  declare namesSynced: number;
  /**
   * The last serialization and how many leading declarations it covers, or -1 once a declaration
   * was changed in place, moved or removed since. Declarations appended after it are serialized
   * onto its end (see serialize()), and a value changed in place is spliced into it (put()).
   */
  declare serialized: string;
  declare serializedCount: number;
  /**
   * Shorthand families (shorthandFamily bits) of the declarations `serialized` covers, or -1 when
   * not computed yet (only an append with shorthand longhands needs them).
   */
  declare serializedFamilies: number;
  /** Whether `serialized` has every declaration on its own, in order (no shorthand grouped). */
  declare serializedPlain: boolean;
  /**
   * Pending single-declaration in-place edit against `serialized` (when >= 0): `serializedCount === names.length`
   * and `serializedPlain` hold, every other declaration matches `serialized`, and `names[spliceIdx]`
   * occupies `spliceOldLen` code units in `serialized`. Flushed lazily in `serialize()`.
   */
  declare spliceIdx: number;
  declare spliceOldLen: number;
  /** Monotonic bitmask of shorthand families ever added since `clear()`. */
  declare families: number;
  /** Monotonic 32-bit bloom bitmask of `nameBit(name)` for non-shorthand properties (`family === 0`). */
  declare plainMask: number;
  /** Cascade cache: -1 = unknown, 0 = no pending-substitution shorthands, 1 = has at least one. */
  declare pendingState: number;

  constructor() {
    this.names = [];
    this.values = [];
    this.important = null;
    this.dirty = false;
    this.namesSynced = 0;
    this.serialized = '';
    this.serializedCount = 0;
    this.serializedFamilies = 0;
    this.serializedPlain = true;
    this.spliceIdx = -1;
    this.spliceOldLen = 0;
    this.families = 0;
    this.plainMask = 0;
    this.pendingState = 0;
  }

  get length(): number {
    return this.names.length;
  }

  indexOf(name: string, from = 0): number {
    const names = this.names;
    for (let i = from; i < names.length; i++) if (names[i] === name) return i;
    return -1;
  }

  isImportant(index: number): boolean {
    return this.important?.[index] === true;
  }

  private markImportant(index: number): void {
    (this.important ??= new Array<boolean>(index + 1))[index] = true;
  }

  clear(): void {
    this.names.length = 0;
    this.values.length = 0;
    this.important = null;
    this.namesSynced = 0;
    this.serialized = '';
    this.serializedCount = 0;
    this.serializedFamilies = 0;
    this.serializedPlain = true;
    this.spliceIdx = -1;
    this.spliceOldLen = 0;
    this.families = 0;
    this.plainMask = 0;
    this.pendingState = 0;
  }

  /** Low-level set: update in place, or append. */
  put(name: string, value: string, important: boolean): void {
    const fam = shorthandFamily(name);
    this.putKnown(name, value, important, fam, fam === 0 ? nameBit(name) : 0);
  }

  /**
   * Low-level set when the caller already knows `family = shorthandFamily(name)` and
   * `bit = family === 0 ? nameBit(name) : 0`.
   * Returns 0 if unchanged, 1 if updated in place, 2 if appended.
   */
  putKnown(name: string, value: string, important: boolean, family: number, bit: number): number {
    const i =
      family === 0
        ? (this.plainMask & bit) === 0
          ? -1
          : this.indexOf(name)
        : (this.families & family) === 0
          ? -1
          : this.indexOf(name);
    if (i === -1) {
      if (this.spliceIdx !== -1) {
        // A large block lands the edit so the append serializes onto the cached text (serializeAppended).
        if (this.names.length > SPLICE_FLUSH_MIN) this.flushSplice();
        else {
          this.serializedCount = -1;
          this.spliceIdx = -1;
        }
      }
      this.names.push(name);
      this.values.push(value);
      if (important) this.markImportant(this.names.length - 1);
      if (family === 0) this.plainMask |= bit;
      else this.families |= family;
      this.pendingState = -1;
      this.dirty = true;
      return 2;
    }
    const oldImp = this.important !== null && this.important[i] === true;
    if (this.values[i] === value && oldImp === important) return 0;
    // A declaration outside every shorthand family is serialized on its own whatever its value,
    // so in a plain serialization only its own text changes. Record the splice lazily instead
    // of slicing `serialized` on every write: when no read happens between writes to different
    // properties of a small block, the second write simply invalidates without ever allocating a
    // string. A large block lands the first edit instead, since serializing it again costs more.
    if (this.serializedCount === this.names.length && this.serializedPlain && family === 0) {
      if (this.spliceIdx === -1) {
        this.spliceIdx = i;
        this.spliceOldLen = name.length + this.values[i].length + (oldImp ? 14 : 3);
      } else if (this.spliceIdx !== i) {
        if (this.names.length > SPLICE_FLUSH_MIN) {
          this.flushSplice();
          this.spliceIdx = i;
          this.spliceOldLen = name.length + this.values[i].length + (oldImp ? 14 : 3);
        } else {
          this.serializedCount = -1;
          this.spliceIdx = -1;
        }
      }
    } else {
      this.serializedCount = -1;
      this.spliceIdx = -1;
    }
    this.values[i] = value;
    if (important) this.markImportant(i);
    else if (oldImp) this.important![i] = false;
    this.dirty = true;
    return 1;
  }

  /**
   * Flushes a deferred single-declaration edit (`spliceIdx`) into a plain `serialized`
   * (declarations joined by one space, each `name: value;` or `name: value !important;`).
   */
  private flushSplice(): void {
    const i = this.spliceIdx;
    const oldLen = this.spliceOldLen;
    this.spliceIdx = -1;
    const names = this.names;
    const values = this.values;
    const imp = this.important;
    // Each preceding declaration contributes ": " and "; ". A priority adds " !important".
    let start = 4 * i;
    for (let j = 0; j < i; j++) start += names[j].length + values[j].length;
    if (imp !== null) {
      for (let j = 0; j < i; j++) {
        if (imp[j]) start += 11;
      }
    }
    const text = this.serialized;
    this.serialized =
      text.slice(0, start) +
      serializeDeclaration(names[i], values[i], imp !== null && imp[i] === true) +
      text.slice(start + oldLen);
  }

  /** Low-level set used while parsing a block: a later declaration moves to the end, but never overrides an important one with a normal one. */
  putParsed(name: string, value: string, important: boolean): void {
    const fam = shorthandFamily(name);
    const bit = fam === 0 ? nameBit(name) : 0;
    const i =
      fam === 0
        ? (this.plainMask & bit) === 0
          ? -1
          : this.indexOf(name)
        : (this.families & fam) === 0
          ? -1
          : this.indexOf(name);
    if (i !== -1) {
      if (this.isImportant(i) && !important) return;
      this.names.splice(i, 1);
      this.values.splice(i, 1);
      this.important?.splice(i, 1);
      if (i < this.namesSynced) this.namesSynced = i;
      this.serializedCount = -1;
      this.spliceIdx = -1;
    } else if (this.spliceIdx !== -1) {
      this.serializedCount = -1;
      this.spliceIdx = -1;
    }
    this.names.push(name);
    this.values.push(value);
    if (important) this.markImportant(this.names.length - 1);
    if (fam === 0) this.plainMask |= bit;
    else this.families |= fam;
    this.pendingState = -1;
  }

  /** Removes `name`; returns true if it was present. */
  removeOne(name: string): boolean {
    const fam = shorthandFamily(name);
    return this.removeOneKnown(name, fam, fam === 0 ? nameBit(name) : 0);
  }

  /** Removes `name` using precomputed `family` and `bit`; returns true if it was present. */
  removeOneKnown(name: string, family: number, bit: number): boolean {
    if (family === 0 ? (this.plainMask & bit) === 0 : (this.families & family) === 0) return false;
    const i = this.indexOf(name);
    if (i === -1) return false;
    this.names.splice(i, 1);
    this.values.splice(i, 1);
    this.important?.splice(i, 1);
    this.dirty = true;
    this.pendingState = -1;
    if (i < this.namesSynced) this.namesSynced = i;
    this.serializedCount = -1;
    this.spliceIdx = -1;
    return true;
  }

  /**
   * https://drafts.csswg.org/cssom/#set-a-css-declaration with value parsing/expansion.
   * `property` must already be normalized (lowercase unless custom). Returns false if the
   * value was invalid (nothing changed).
   */
  setValue(property: string, value: string, important: boolean, parsing: boolean): boolean {
    property = canonicalPropertyName(property);
    if (isCustomPropertyName(property)) {
      const v = normalizeCustom(value);
      if (v === null) return false;
      if (parsing) this.putParsed(property, v, important);
      else this.putKnown(property, v, important, 0, nameBit(property));
      return true;
    }
    if (isExpandedShorthand(property)) {
      return this.setExpandedShorthand(
        property,
        value,
        important,
        parsing,
        longhandsOf(property)!,
        shorthandCacheFor(property),
      );
    }
    if (!isSupportedProperty(property)) return false;
    const v = normalizeLonghand(property, value);
    if (v === null) return false;
    this.putOrParsed(property, v, important, parsing);
    // A longhand set after a stored (unexpanded) shorthand overrides part of it; keep both like jsdom.
    return true;
  }

  /** Expanded-shorthand path of `setValue`, callable directly with closure-cached `longhands` and `cache`. */
  setExpandedShorthand(
    property: string,
    value: string,
    important: boolean,
    parsing: boolean,
    longhands: string[],
    cache: ShorthandCache,
  ): boolean {
    let entry: ShorthandCacheEntry | null | undefined;
    if (value === cache.lastIn) {
      entry = cache.lastOut;
    } else {
      entry = cache.values.get(value);
      if (entry === undefined) entry = computeShorthandEntry(property, value, longhands, cache.values);
      if (value.length <= 64) {
        cache.lastIn = value;
        cache.lastOut = entry;
      }
    }
    if (entry === null) return false;
    if (entry === KEEP_SHORTHAND_ENTRY) {
      // Pending-substitution (var()) or unexpandable value: store the shorthand itself.
      for (let i = 0; i < longhands.length; i++) this.removeOne(longhands[i]);
      this.putOrParsed(property, value.trim(), important, parsing);
      this.families |= shorthandFamily(longhands[0]);
      return true;
    }
    const fam = entry.family;
    const vals = entry.vals;
    if ((this.families & fam) === 0) {
      // Fast path: no declaration of this shorthand's family exists yet, so skip all
      // indexOf scans and extend the cached serialization directly when up to date.
      const names = this.names;
      const values = this.values;
      const from = names.length;
      const len = longhands.length;
      for (let i = 0; i < len; i++) {
        names.push(longhands[i]);
        values.push(vals[i]);
      }
      if (important) {
        const imp = (this.important ??= new Array<boolean>(from + len));
        for (let i = 0; i < len; i++) imp[from + i] = true;
      }
      this.families |= fam;
      this.dirty = true;
      if (this.spliceIdx !== -1) {
        this.serializedCount = -1;
        this.spliceIdx = -1;
      } else if (!parsing && this.serializedCount === from && entry.serialized !== '') {
        const piece = important ? entry.serializedImportant : entry.serialized;
        this.serialized = this.serialized === '' ? piece : this.serialized + ' ' + piece;
        this.serializedCount = names.length;
        this.serializedPlain = false;
        if (this.serializedFamilies !== -1) this.serializedFamilies |= fam;
      }
      return true;
    }
    this.removeOne(property);
    for (let i = 0; i < longhands.length; i++) this.putOrParsed(longhands[i], vals[i], important, parsing);
    return true;
  }

  putOrParsed(name: string, value: string, important: boolean, parsing: boolean): void {
    if (parsing) this.putParsed(name, value, important);
    else this.put(name, value, important);
  }

  /** https://drafts.csswg.org/cssom/#parse-a-css-declaration-block — replaces the contents. */
  parse(text: string): void {
    this.clear();
    if (text === '') return;
    this.addRaw(parseDeclarationList(text));
  }

  addRaw(decls: RawDecl[]): void {
    for (let i = 0; i < decls.length; i++) {
      const d = decls[i];
      // Property names are ASCII case-insensitive: not toLowerCase, which folds U+212A KELVIN SIGN to "k".
      const name = isCustomPropertyName(d.name) ? d.name : asciiLowercase(d.name);
      this.setValue(name, d.value, d.important, true);
    }
  }

  /** Removes a property (expanding shorthands); returns true if anything was removed. */
  remove(property: string): boolean {
    property = canonicalPropertyName(property);
    let removed = this.removeOne(property);
    const longhands = longhandsOf(property);
    if (longhands !== undefined) for (const l of longhands) if (this.removeOne(l)) removed = true;
    return removed;
  }

  /** https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-getpropertyvalue */
  getPropertyValue(property: string): string {
    property = canonicalPropertyName(property);
    const fam = shorthandFamily(property);
    if (fam === 0 ? (this.plainMask & nameBit(property)) !== 0 : (this.families & fam) !== 0) {
      const i = this.indexOf(property);
      if (i !== -1) return this.values[i];
    }
    const longhands = longhandsOf(property);
    if (longhands === undefined) return '';
    if ((this.families & shorthandFamily(longhands[0])) === 0) return '';
    const vals: string[] = [];
    let imp = -1;
    for (const l of longhands) {
      const j = this.indexOf(l);
      if (j === -1) return '';
      const li = this.isImportant(j) ? 1 : 0;
      if (imp === -1) imp = li;
      else if (imp !== li) return '';
      vals.push(this.values[j]);
    }
    return serializeShorthand(property, vals, false);
  }

  /** https://drafts.csswg.org/cssom/#dom-cssstyledeclaration-getpropertypriority */
  getPropertyPriority(property: string): string {
    if (this.important === null) return '';
    property = canonicalPropertyName(property);
    const i = this.indexOf(property);
    if (i !== -1) return this.isImportant(i) ? 'important' : '';
    const longhands = longhandsOf(property);
    if (longhands === undefined) return '';
    for (const l of longhands) {
      const j = this.indexOf(l);
      if (j === -1 || !this.isImportant(j)) return '';
    }
    return 'important';
  }

  /**
   * https://drafts.csswg.org/cssom/#serialize-a-css-declaration-block, incrementally.
   *
   * React writes inline styles one property at a time on mount, and every write serializes the
   * block into the style attribute (CSSStyleDeclaration._changed), so an element with N inline
   * properties serialized N(N+1)/2 declarations. When the only changes since the last call are
   * appended declarations, the result is the previous text followed by the appended declarations
   * serialized on their own. The shorthand loop can only group declarations of one shorthand
   * family, so that holds unless an appended longhand shares a family with an earlier
   * declaration; then the whole block is serialized again.
   * bench dom/inline-style-mount (8 properties on 500 elements): 1.18 → 0.80 ms, allocation
   * 3.8 → 2.0 MB per iteration; dom/inline-style-shorthand-mount (Base UI's visually hidden
   * input, with border/padding/margin): 3.0 → 1.5 ms, 7.2 → 2.9 MB (Node 26.12, 11 paired
   * samples each).
   */
  serialize(): string {
    const n = this.names.length;
    const from = this.serializedCount;
    if (from === n) {
      if (this.spliceIdx !== -1) this.flushSplice();
      return this.serialized;
    }
    this.spliceIdx = -1;
    if (from < 0 || !this.serializeAppended(from)) {
      this.serialized = this.serializeAll(0);
      this.serializedCount = n;
      this.serializedFamilies = -1;
      this.serializedPlain = !lastSerializationGrouped;
    }
    return this.serialized;
  }

  /**
   * serialize() after appends only: extends `serialized` with the declarations from `from` on,
   * unless one of them shares a shorthand family with an earlier declaration (returns false).
   */
  serializeAppended(from: number): boolean {
    const names = this.names;
    const n = names.length;
    if (this.families === 0) {
      const appended = this.serializeAll(from);
      this.serialized = this.serialized === '' ? appended : this.serialized + ' ' + appended;
      this.serializedCount = n;
      return true;
    }
    let families = 0;
    for (let i = from; i < n; i++) families |= shorthandFamily(names[i]);
    let before = this.serializedFamilies;
    if (families !== 0 && before === -1) {
      before = 0;
      for (let i = 0; i < from; i++) before |= shorthandFamily(names[i]);
    }
    if ((families & before) !== 0) return false;
    const appended = this.serializeAll(from);
    if (lastSerializationGrouped) this.serializedPlain = false;
    this.serialized = this.serialized === '' ? appended : this.serialized + ' ' + appended;
    this.serializedCount = n;
    this.serializedFamilies = before === -1 ? -1 : before | families;
    return true;
  }

  /**
   * https://drafts.csswg.org/cssom/#serialize-a-css-declaration-block over the declarations from
   * `from` on, as if they were the whole block (no cache). serialize() passes a `from` past 0 only
   * when no shorthand family has declarations on both sides of it.
   */
  serializeAll(from = 0): string {
    const names = this.names;
    const values = this.values;
    const n = names.length;
    lastSerializationGrouped = false;
    if (n === from) return '';
    // A single declaration cannot combine into any of the expanded shorthands.
    if (n === from + 1) return serializeDeclaration(names[from], values[from], this.isImportant(from));
    if (this.families === 0) {
      let out = serializeDeclaration(names[from], values[from], this.isImportant(from));
      for (let i = from + 1; i < n; i++) {
        out += ' ' + serializeDeclaration(names[i], values[i], this.isImportant(i));
      }
      return out;
    }
    let out = '';
    const count = n - from;
    const useMask = count <= 32;
    let doneMask = 0;
    let doneSet: Set<number> | null = null;
    let grouped = false;
    for (let i = from; i < n; i++) {
      const rel = i - from;
      if (useMask ? (doneMask & (1 << rel)) !== 0 : doneSet !== null && doneSet.has(i)) continue;
      const name = names[i];
      const important = this.isImportant(i);
      const shorthands = shorthandsContaining(name);
      let emitted = false;
      if (shorthands !== undefined) {
        for (let s = 0; s < shorthands.length && !emitted; s++) {
          const sh = shorthands[s];
          const longhands = longhandsOf(sh)!;
          const len = longhands.length;
          // Usually some longhand is missing: check before collecting values (fewer declarations
          // than longhands rules it out without a lookup).
          if (len > count) continue;
          let ok = true;
          for (let k = 0; k < len; k++) {
            const lh = longhands[k];
            const hint = i + k;
            const j = hint < n && names[hint] === lh ? hint : this.indexOf(lh, from);
            if (
              j === -1 ||
              this.isImportant(j) !== important ||
              (useMask ? (doneMask & (1 << (j - from))) !== 0 : doneSet !== null && doneSet.has(j))
            ) {
              ok = false;
              break;
            }
            scratchIdxs[k] = j;
            scratchVals[k] = values[j];
          }
          if (!ok) continue;
          scratchVals.length = len;
          const v = serializeShorthand(sh, scratchVals, false);
          scratchVals.length = 0;
          if (v === '') continue;
          grouped = true;
          if (useMask) {
            for (let k = 0; k < len; k++) doneMask |= 1 << (scratchIdxs[k] - from);
          } else {
            if (doneSet === null) doneSet = new Set();
            for (let k = 0; k < len; k++) doneSet.add(scratchIdxs[k]);
          }
          out += (out === '' ? '' : ' ') + serializeDeclaration(sh, v, important);
          emitted = true;
        }
      }
      if (emitted) continue;
      out += (out === '' ? '' : ' ') + serializeDeclaration(name, values[i], important);
    }
    lastSerializationGrouped = grouped;
    return out;
  }
}

/**
 * Declaration count above which a change arriving while an in-place edit is pending (DeclBlock
 * `spliceIdx`) lands that edit into `serialized` rather than dropping the cached text: dropping
 * it is free for a small block written several times between reads (bench dom/inline-style-churn,
 * 11 properties), but makes the next read serialize a large block again (514 declarations, two
 * edits then a read, 2,000 rounds: 19.4 ms when dropped, 2.3 ms when every edit was spliced in
 * eagerly as before deferring).
 */
const SPLICE_FLUSH_MIN = 32;

/** Whether the last serializeAll() grouped declarations into a shorthand (read right after it). */
let lastSerializationGrouped = false;
/** Scratch buffers for serializeAll (never retained past serializeShorthand). */
const scratchVals: string[] = [];
const scratchIdxs: number[] = [];

/** Single bit in `DeclBlock.plainMask` for a non-shorthand property name (`family === 0`). */
export function nameBit(name: string): number {
  const len = name.length;
  return 1 << ((name.charCodeAt(0) * 31 + name.charCodeAt(len >> 1) * 17 + name.charCodeAt(len - 1) * 7 + len) & 31);
}

/** https://drafts.csswg.org/cssom/#serialize-a-css-declaration */
function serializeDeclaration(property: string, value: string, important: boolean): string {
  return property + ': ' + value + (important ? ' !important;' : ';');
}

export interface ShorthandCacheEntry {
  vals: string[];
  family: number;
  serialized: string;
  serializedImportant: string;
}

/** longhandValues' answer for var() and multi-layer values: keep the shorthand as one declaration. */
const KEEP_SHORTHAND_ENTRY: ShorthandCacheEntry = {
  vals: MULTI_LAYER,
  family: 0,
  serialized: '',
  serializedImportant: '',
};

export interface ShorthandCache {
  values: Map<string, ShorthandCacheEntry | null>;
  lastIn: string;
  lastOut: ShorthandCacheEntry | null;
}

const shorthandValues = new Map<string, ShorthandCache>();

/** Returns the per-property shorthand expansion memo (shared across named setters and setValue). */
export function shorthandCacheFor(property: string): ShorthandCache {
  let cache = shorthandValues.get(property);
  if (cache === undefined) {
    cache = { values: new Map(), lastIn: '', lastOut: null };
    shorthandValues.set(property, cache);
  }
  return cache;
}

/**
 * Computes and memoizes the longhand values (longhandsOf order) an expanded shorthand declaration
 * sets, KEEP_SHORTHAND_ENTRY, or null if the value is invalid. The result is shared: callers must
 * not modify it.
 */
function computeShorthandEntry(
  property: string,
  value: string,
  longhands: string[],
  byValue: Map<string, ShorthandCacheEntry | null>,
): ShorthandCacheEntry | null {
  let vals: string[] | null = null;
  const trimmed = value.trim();
  const comps = trimmed === '' ? null : splitComponents(trimmed);
  if (comps === null) vals = null;
  else if (comps.length === 1 && comps[0].type === TK_IDENT && isCSSWideKeyword(comps[0].lower))
    vals = new Array(longhands.length).fill(comps[0].lower);
  else if (containsVar(trimmed)) vals = MULTI_LAYER;
  else vals = expandShorthand(property, trimmed);
  let result: ShorthandCacheEntry | null;
  if (vals === null) result = null;
  else if (vals === MULTI_LAYER) result = KEEP_SHORTHAND_ENTRY;
  else {
    const shText = serializeShorthand(property, vals, false);
    result = {
      vals,
      family: shorthandFamily(longhands[0]),
      serialized: shText === '' ? '' : serializeDeclaration(property, shText, false),
      serializedImportant: shText === '' ? '' : serializeDeclaration(property, shText, true),
    };
  }
  if (byValue.size === 256) byValue.clear();
  byValue.set(value, result);
  return result;
}

/** Parses a style attribute / declaration list into a fresh block. */
export function parseDeclBlock(text: string): DeclBlock {
  const b = new DeclBlock();
  b.parse(text);
  return b;
}
