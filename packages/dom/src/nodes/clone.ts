// https://dom.spec.whatwg.org/#concept-node-clone
// https://dom.spec.whatwg.org/#concept-node-equals

import {
  CDATA_SECTION_NODE,
  COMMENT_NODE,
  DOCUMENT_FRAGMENT_NODE,
  DOCUMENT_NODE,
  DOCUMENT_TYPE_NODE,
  ELEMENT_NODE,
  HTML_NS,
  PROCESSING_INSTRUCTION_NODE,
  TEXT_NODE,
  ATTRIBUTE_NODE,
  F_ARIA_ATTRS,
  F_CLASS_ATTR,
  F_CONTENTEDITABLE_ATTR,
  F_DATA_ATTRS,
  F_FORM_ATTR,
  F_HAS_SHADOW,
  F_HAS_STYLE_ATTR,
  F_HIDDEN_OR_POPOVER,
  F_INERT_ATTR,
  F_ROLE_ATTR,
  F_STYLE_DIRTY,
  F_TABINDEX_ATTR,
} from "./constants.ts";
import { noteInlineStyle } from "../css/inline-count.ts";
import { findAttributeByNamespace, syncStyleAttribute } from "./attributes.ts";
import { AttrRecord, type NodeImpl } from "./NodeImpl.ts";
import type { Document } from "./Document.ts";
import type { Element } from "./Element.ts";
import { appendDetached, connectDetachedChildren } from "./tree.ts";
import { attrValue } from "./Node.ts";
import {
  ceReactionsPending,
  createCloneElementImpl,
  createElementImpl,
  createHtmlElementByTag,
  flushCEReactions,
} from "./create.ts";
import {
  $clonable,
  $customSeen,
  $declarative,
  $delegatesFocus,
  $disabledFieldsetSeen,
  $formAttrSeen,
  $impl,
  $mode,
  $serializable,
  $shadowRoot,
  $slotAssignment,
} from "../keys.ts";
import { T } from "./tags.ts";

/** Clone `node` into `doc`. Deep clones build the copy detached and never fire hooks. */
export function cloneNode(node: NodeImpl, doc: Document, deep: boolean): NodeImpl {
  const copy = cloneTree(node, doc, deep);
  // Custom element upgrade reactions enqueued for the copies ([CEReactions] on cloneNode,
  // importNode & co.; html/custom-elements.ts).
  if (ceReactionsPending) flushCEReactions();
  return copy;
}

function cloneTree(node: NodeImpl, doc: Document, deep: boolean): NodeImpl {
  const copy = cloneOne(node, doc, deep);
  if (deep) {
    for (let c = node.first; c !== null; c = c.next)
      appendDetached(cloneTree(c, copy.type === DOCUMENT_NODE ? (copy.node as Document) : doc, true), copy);
    // A Document clone is connected: its copied descendants become connected too (id index,
    // connected steps), as if appended with the insert algorithm.
    if (copy.type === DOCUMENT_NODE && copy.first !== null) connectDetachedChildren(copy);
  }
  // Clonable shadow roots are cloned with their host, regardless of `deep`
  // (https://dom.spec.whatwg.org/#concept-node-clone step for shadow hosts).
  if ((node.flags & F_HAS_SHADOW) !== 0) {
    const shadow = (node.node as Element)[$shadowRoot]!;
    if (shadow[$clonable]) {
      const copyShadow = (copy.node as Element).attachShadow({
        mode: shadow[$mode],
        clonable: true,
        serializable: shadow[$serializable],
        delegatesFocus: shadow[$delegatesFocus],
        slotAssignment: shadow[$slotAssignment],
      });
      copyShadow[$declarative] = shadow[$declarative];
      for (let c = shadow[$impl].first; c !== null; c = c.next)
        appendDetached(cloneTree(c, doc, true), copyShadow[$impl]);
    }
  }
  return copy;
}

function cloneOne(node: NodeImpl, doc: Document, deep: boolean): NodeImpl {
  switch (node.type) {
    case ELEMENT_NODE: {
      // With custom elements in use for either document, the copy keeps the source's "is" value
      // and a defined custom element gets an upgrade reaction (html/custom-elements.ts).
      const el =
        node.doc[$customSeen] || doc[$customSeen]
          ? createCloneElementImpl(doc, node)
          : node.ns === HTML_NS && node.prefix === null && node.tag !== 0
            ? createHtmlElementByTag(doc, node.name, node.tag)
            : createElementImpl(doc, node.name, node.ns, node.prefix);
      const attrs = node.attrs;
      if (attrs !== null) {
        if ((node.flags & F_STYLE_DIRTY) !== 0) syncStyleAttribute(node);
        const copied: AttrRecord[] = new Array(attrs.length);
        for (let i = 0; i < attrs.length; i++) {
          const a = attrs[i];
          const r = a.rare;
          copied[i] =
            r === null
              ? new AttrRecord(a.localName, a.value, null, null)
              : new AttrRecord(a.localName, a.value, r.ns, r.prefix);
        }
        el.attrs = copied;
        el.id = node.id;
        el.flags |=
          node.flags &
          (F_HAS_STYLE_ATTR |
            F_HIDDEN_OR_POPOVER |
            F_CLASS_ATTR |
            F_ARIA_ATTRS |
            F_DATA_ATTRS |
            F_TABINDEX_ATTR |
            F_CONTENTEDITABLE_ATTR |
            F_INERT_ATTR |
            F_FORM_ATTR |
            F_ROLE_ATTR);
        if ((el.flags & F_HAS_STYLE_ATTR) !== 0) noteInlineStyle(doc, 1);
        if ((node.flags & F_FORM_ATTR) !== 0) el.doc[$formAttrSeen] = true;
        if (el.tag === T.fieldset && findAttributeByNamespace(el, null, "disabled") !== null)
          el.doc[$disabledFieldsetSeen] = true;
      }
      // Element-specific cloning steps (input value/checkedness, template contents, ...).
      (node.node as Element)._cloningSteps(el.node as Element, deep); // `deep` = the spec's subtree flag (template contents)
      return el;
    }
    case TEXT_NODE:
      return doc.createTextNode(node.data)[$impl];
    case CDATA_SECTION_NODE:
      // Not via createCDATASection: cloning into an HTML document must not throw.
      return new (node.node.constructor as new (data: string, doc: Document) => { [$impl]: NodeImpl })(node.data, doc)[
        $impl
      ];
    case COMMENT_NODE:
      return doc.createComment(node.data)[$impl];
    case PROCESSING_INSTRUCTION_NODE:
      // https://dom.spec.whatwg.org/#concept-node-clone: copy target and data as they are; not via
      // createProcessingInstruction, whose name and "?>" checks would reject parsed data.
      return new (node.node.constructor as new (target: string, data: string, doc: Document) => { [$impl]: NodeImpl })(
        node.name,
        node.data,
        doc,
      )[$impl];
    case DOCUMENT_FRAGMENT_NODE:
      return doc.createDocumentFragment()[$impl];
    case DOCUMENT_TYPE_NODE: {
      const dt = node.node as unknown as { name: string; publicId: string; systemId: string };
      return doc.implementation.createDocumentType(dt.name, dt.publicId, dt.systemId)[$impl];
    }
    case DOCUMENT_NODE:
      return (node.node as Document)._cloneDocument()[$impl];
    case ATTRIBUTE_NODE: {
      const a = doc.createAttributeNS(node.ns, node.prefix === null ? node.name : node.prefix + ":" + node.name);
      // An attached Attr's value lives in its element's record (and a style attribute's may still be
      // unserialized), not in `data`.
      a.value = attrValue(node.node);
      return a[$impl];
    }
  }
  throw new DOMException("Cannot clone this node.", "NotSupportedError");
}

export function isEqualNode(a: NodeImpl, b: NodeImpl): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  switch (a.type) {
    case DOCUMENT_TYPE_NODE: {
      const x = a.node as unknown as { name: string; publicId: string; systemId: string };
      const y = b.node as unknown as { name: string; publicId: string; systemId: string };
      if (x.name !== y.name || x.publicId !== y.publicId || x.systemId !== y.systemId) return false;
      break;
    }
    case ELEMENT_NODE: {
      if (a.ns !== b.ns || a.prefix !== b.prefix || a.name !== b.name) return false;
      if ((a.flags & F_STYLE_DIRTY) !== 0) syncStyleAttribute(a);
      if ((b.flags & F_STYLE_DIRTY) !== 0) syncStyleAttribute(b);
      const aa = a.attrs;
      const ba = b.attrs;
      if (aa === ba) break;
      if (aa === null || ba === null || aa.length !== ba.length) return false;
      // Clones and repeated renders usually preserve attribute order.
      let i = 0;
      for (; i < aa.length; i++) {
        const x = aa[i];
        const y = ba[i];
        if (x.localName !== y.localName || x.ns !== y.ns) break;
        if (x.value !== y.value) return false;
      }
      for (; i < aa.length; i++) {
        const x = aa[i];
        const match = findAttributeByNamespace(b, x.ns, x.localName);
        if (match === null || match.value !== x.value) return false;
      }
      break;
    }
    case ATTRIBUTE_NODE:
      if (a.ns !== b.ns || a.name !== b.name || attrValue(a.node) !== attrValue(b.node)) return false;
      break;
    case PROCESSING_INSTRUCTION_NODE:
      if (a.name !== b.name || a.data !== b.data) return false;
      break;
    case TEXT_NODE:
    case CDATA_SECTION_NODE:
    case COMMENT_NODE:
      if (a.data !== b.data) return false;
      break;
  }
  if (a.childCount !== b.childCount) return false;
  for (let x = a.first, y = b.first; x !== null && y !== null; x = x.next, y = y.next) {
    if (!isEqualNode(x, y)) return false;
  }
  return true;
}
