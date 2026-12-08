// https://w3c.github.io/mathml-core/#dom-mathmlelement — every MathML-namespace element.

import { Element } from "../nodes/Element.ts";
import type { CSSStyleDeclaration } from "../css/CSSStyleDeclaration.ts";
import { installHTMLOrSVGElement } from "./HTMLElement.ts";

export class MathMLElement extends Element {
  declare style: CSSStyleDeclaration;
}
installHTMLOrSVGElement(MathMLElement);
