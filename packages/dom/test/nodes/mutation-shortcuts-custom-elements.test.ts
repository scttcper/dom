/**
 * What the detached-tree append of cloning and the lazily built label index must still get right
 * when custom element reactions run in the middle of them. Custom elements switch the mutation
 * shortcuts of nodes/tree.ts off for the module instance, which is why these cases are not in
 * mutation-shortcuts.test.ts.
 *
 * Spec:
 *   - clone a node (step 6 appends the copies of the children): https://dom.spec.whatwg.org/#concept-node-clone
 *   - Node.childNodes (a live NodeList): https://dom.spec.whatwg.org/#dom-node-childnodes
 *   - custom element upgrade and reactions: https://html.spec.whatwg.org/#custom-element-reactions
 *   - labels of a labelable element: https://html.spec.whatwg.org/#dom-lfe-labels
 */
import { describe } from "vitest";
import { differential, type AnyWindow } from "../../../../tests/compat/src/harness.ts";

describe("cloning a custom element whose constructor reads childNodes — https://dom.spec.whatwg.org/#concept-node-clone", () => {
  differential("the clone's live childNodes list holds the children appended after the constructor ran", (w) => {
    const d = w.document;
    w.customElements.define(
      "x-wrap",
      class extends w.HTMLElement {
        constructor() {
          super();
          void this.childNodes;
        }
      },
    );
    const el = d.createElement("x-wrap");
    el.innerHTML = "<template><b></b></template><i></i>";
    const clone = el.cloneNode(true);
    return [clone.childElementCount, Array.from(clone.childNodes, (n: AnyWindow) => n.nodeName), clone.innerHTML];
  });
});

describe("labels looked up while a label is being connected — https://html.spec.whatwg.org/#dom-lfe-labels", () => {
  differential("a label[for] later in the subtree being inserted is listed once, after and not during", (w) => {
    const d = w.document;
    d.body.innerHTML = "<input id=x>";
    const input = d.getElementById("x");
    let during = -1;
    w.customElements.define(
      "x-probe",
      class extends w.HTMLElement {
        connectedCallback() {
          during = input.labels.length;
        }
      },
    );
    const wrapper = d.createElement("div");
    wrapper.innerHTML =
      "<x-probe></x-probe><details name=g open></details><details name=g open></details><label for=x></label>";
    d.body.append(wrapper);
    const after = Array.from(input.labels);
    return [during >= 0, after.length, new Set(after).size];
  });
});
