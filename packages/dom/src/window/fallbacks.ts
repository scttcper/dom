// DOMParser / XMLSerializer / Document.parseHTMLUnsafe on top of the parser area's entry
// points.

import { Document } from "../nodes/Document.ts";
import type { Node } from "../nodes/Node.ts";
import { parseDocument, parseHTMLUnsafe, parseXML } from "../parser/index.ts";
import { serializeXML } from "../serializer/index.ts";
import { currentWindowOrNull } from "./current.ts";
import { $contentType, $impl, $url } from "../keys.ts";

const SUPPORTED_TYPES = ["text/html", "text/xml", "application/xml", "application/xhtml+xml", "image/svg+xml"];

/** A document without a browsing context (scripting disabled): `source` parsed as HTML, or as XML of type `type`. */
export function parseSource(source: string, type: string, url: string): Document {
  if (type === "text/html") {
    const doc = Document._createHTML(null, url);
    parseDocument(source, doc);
    return doc;
  }
  const doc = new Document();
  doc[$contentType] = type;
  doc[$url] = url;
  parseXML(source, doc, type);
  return doc;
}

/** https://html.spec.whatwg.org/#dom-domparser-parsefromstring */
export class DOMParser {
  parseFromString(string: string, type: string): Document {
    const url = currentWindowOrNull()?.document.URL ?? "about:blank";
    type = String(type);
    if (!SUPPORTED_TYPES.includes(type)) {
      throw new TypeError(
        `Failed to execute 'parseFromString' on 'DOMParser': The provided value '${type}' is not a valid enum value of type DOMParserSupportedType.`,
      );
    }
    return parseSource(String(string), type, url);
  }
}

/** https://w3c.github.io/DOM-Parsing/#the-xmlserializer-interface */
export class XMLSerializer {
  serializeToString(root: Node): string {
    return serializeXML(root[$impl], false);
  }
}

/** https://html.spec.whatwg.org/#dom-parsehtmlunsafe — installed as the static Document.parseHTMLUnsafe. */
export function documentParseHTMLUnsafe(html: string): Document {
  const doc = Document._createHTML(null, "about:blank");
  parseHTMLUnsafe(String(html), doc);
  return doc;
}
