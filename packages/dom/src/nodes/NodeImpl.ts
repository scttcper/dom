import type { Attr } from "./Attr.ts";
import type { Document } from "./Document.ts";
import type { Node } from "./Node.ts";
import { ELEMENT_NODE, HTML_NS, MATHML_NS, SVG_NS } from "./constants.ts";

/** The rarely present parts of an attribute: a namespace/prefix, or a materialized `Attr` node. */
export class AttrRare {
  /** Qualified name (`prefix:localName` or `localName`). */
  declare name: string;
  declare ns: string | null;
  declare prefix: string | null;
  declare attr: Attr | null;

  constructor(name: string, ns: string | null, prefix: string | null) {
    this.name = name;
    this.ns = ns;
    this.prefix = prefix;
    this.attr = null;
  }
}

/**
 * One attribute of an element. Stored in `NodeImpl.attrs` in attribute-list order
 * (https://dom.spec.whatwg.org/#concept-element-attribute). The public `Attr` node is
 * created lazily (`attributes`, `getAttributeNode`) and cached in `attr`.
 *
 * Memory: almost every attribute an app sets has no namespace, no prefix and no `Attr` node,
 * so the record holds only `localName`, `value` and a `rare` slot (48 B instead of 72 B
 * with six fields); `name`/`ns`/`prefix`/`attr` read through it. One class, so the
 * accessors stay monomorphic and inline.
 *
 * `value` of the `style` record lags behind `element.style` while the element has
 * `F_STYLE_DIRTY` (inline style writes are serialized on demand): code that reads values off
 * `NodeImpl.attrs` itself, instead of through nodes/attributes.ts, calls `syncStyleAttribute(el)`
 * first. test/css/lazy-style-attribute.test.ts walks every reader.
 */
export class AttrRecord {
  declare localName: string;
  declare value: string;
  declare rare: AttrRare | null;

  constructor(localName: string, value: string, ns: string | null, prefix: string | null) {
    this.localName = localName;
    this.value = value;
    this.rare =
      ns === null && prefix === null
        ? null
        : new AttrRare(prefix === null ? localName : prefix + ":" + localName, ns, prefix);
  }

  /** Qualified name (`prefix:localName` or `localName`). */
  get name(): string {
    const r = this.rare;
    return r === null ? this.localName : r.name;
  }

  get ns(): string | null {
    const r = this.rare;
    return r === null ? null : r.ns;
  }

  get prefix(): string | null {
    const r = this.rare;
    return r === null ? null : r.prefix;
  }

  get attr(): Attr | null {
    const r = this.rare;
    return r === null ? null : r.attr;
  }

  set attr(attr: Attr | null) {
    if (this.rare === null) {
      if (attr === null) return;
      this.rare = new AttrRare(this.localName, null, null);
    }
    this.rare.attr = attr;
  }
}

// Every unprefixed HTML, SVG and MathML node can use the same pair for its namespace.
// Keep user-supplied namespaces and prefixes on the node that owns them.
interface Namespace {
  readonly ns: string | null;
  readonly prefix: string | null;
}

const noNamespace: Namespace = Object.freeze({ ns: null, prefix: null });
const htmlNamespace: Namespace = Object.freeze({ ns: HTML_NS, prefix: null });
const svgNamespace: Namespace = Object.freeze({ ns: SVG_NS, prefix: null });
const mathNamespace: Namespace = Object.freeze({ ns: MATHML_NS, prefix: null });

/**
 * The internal, monomorphic record behind every DOM node.
 *
 * Why this exists: public wrappers (`HTMLDivElement`, `HTMLInputElement`, `Text`, ...) each
 * have their own prototype, so V8 gives them different hidden classes. Tree walks that read
 * fields off the wrappers go megamorphic once a document mixes more than ~4 element classes,
 * which measured ~3x slower than walking a single class. Every node therefore owns exactly
 * one `NodeImpl` (one hidden class for all node types), and every hot internal algorithm —
 * tree mutation, selector matching, role/name computation, text content, serialization,
 * Testing Library queries — walks `NodeImpl`s, touching the wrapper only to return it.
 *
 * Rules:
 * - Never add fields outside the constructor, never delete fields, never store a value of a
 *   different kind in a field (keep the shape and field representations stable).
 * - Per-type data that is not hot belongs on the wrapper (e.g. input value/checkedness on
 *   `HTMLInputElement`), not here.
 * - New hot fields need a note in docs/ARCHITECTURE.md.
 */
export class NodeImpl {
  /** The public wrapper object. */
  declare node: Node;
  /** https://dom.spec.whatwg.org/#dom-node-nodetype */
  declare type: number;
  /** Node document. For a Document node, the document itself. */
  declare doc: Document;
  declare parent: NodeImpl | null;
  declare first: NodeImpl | null;
  declare last: NodeImpl | null;
  declare prev: NodeImpl | null;
  declare next: NodeImpl | null;
  declare childCount: number;
  /** Bit set of `F_*` flags from constants.ts. */
  declare flags: number;
  /** `tagId(localName)` for HTML-namespace elements, else 0. */
  declare tag: number;
  /** Element local name (lowercase for HTML) / doctype name / PI target / attr local name; "" otherwise. */
  declare name: string;
  declare private namespace: Namespace;
  /** Element attribute list, null until the first attribute is set. */
  declare attrs: AttrRecord[] | null;
  /** Only elements mirror an id. Character data, attributes and doctypes use this slot for data. */
  declare private idOrData: string;
  /** Lazily split class attribute tokens (null = not computed / invalidated). */
  declare classes: readonly string[] | null;
  /**
   * Per-node cache slot for subsystems (aria role/name caches, computed style). Always an
   * object of class `NodeCache` or null so the field stays monomorphic. See nodes/cache.ts.
   */
  declare cache: object | null;

  constructor(node: Node, type: number, doc: Document) {
    this.node = node;
    this.type = type;
    this.doc = doc;
    this.parent = null;
    this.first = null;
    this.last = null;
    this.prev = null;
    this.next = null;
    this.childCount = 0;
    this.flags = 0;
    this.tag = 0;
    this.name = "";
    this.namespace = noNamespace;
    this.attrs = null;
    this.idOrData = "";
    this.classes = null;
    this.cache = null;
  }

  setNamespace(ns: string | null, prefix: string | null): void {
    if (prefix !== null) this.namespace = { ns, prefix };
    else if (ns === HTML_NS) this.namespace = htmlNamespace;
    else if (ns === SVG_NS) this.namespace = svgNamespace;
    else if (ns === null) this.namespace = noNamespace;
    else if (ns === MATHML_NS) this.namespace = mathNamespace;
    else this.namespace = { ns, prefix };
  }

  get ns(): string | null {
    return this.namespace.ns;
  }
  get prefix(): string | null {
    return this.namespace.prefix;
  }
  get id(): string {
    return this.type === ELEMENT_NODE ? this.idOrData : "";
  }
  set id(id: string) {
    this.idOrData = id;
  }
  get data(): string {
    return this.type === ELEMENT_NODE ? "" : this.idOrData;
  }
  set data(data: string) {
    this.idOrData = data;
  }
}
