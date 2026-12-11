/**
 * Exclusive `<details>` accordions — differential against jsdom, which added them (and
 * `details.name`) in 31.2.
 *
 * Spec:
 *   - the details element:                 https://html.spec.whatwg.org/#the-details-element
 *   - details name group:                  https://html.spec.whatwg.org/#details-name-group
 *   - attribute change steps:              https://html.spec.whatwg.org/#the-details-element:concept-element-attributes-change-ext
 *   - insertion steps:                     https://html.spec.whatwg.org/#the-details-element:html-element-insertion-steps
 *   - ensure exclusivity by closing given: https://html.spec.whatwg.org/#ensure-details-exclusivity-by-closing-the-given-element-if-needed
 *   - summary activation behavior:         https://html.spec.whatwg.org/#the-summary-element:activation-behaviour
 *   - create an element for a token:       https://html.spec.whatwg.org/#create-an-element-for-the-token (step 25)
 */
import { describe } from "vitest";
import { differential, differentialAsync, type AnyWindow } from "../../src/harness.ts";

const GROUP =
  "<details id=a name=g><summary id=sa>a</summary></details>" +
  "<details id=b name=g><summary id=sb>b</summary></details>" +
  "<details id=c name=other><summary>c</summary></details>";

function openIds(w: AnyWindow): string {
  return [...w.document.querySelectorAll("details[open]")].map((d: AnyWindow) => d.id).join(",");
}

describe("the details element — https://html.spec.whatwg.org/#the-details-element", () => {
  differential("name reflects the content attribute", (w) => {
    w.document.body.innerHTML = "<details id=d></details>";
    const d = w.document.getElementById("d");
    const initial = d.name;
    d.name = "group";
    return { initial, name: d.name, attr: d.getAttribute("name") };
  });

  differential("attribute change steps: opening one details closes the others in its name group", (w) => {
    w.document.body.innerHTML = GROUP;
    const doc = w.document;
    doc.getElementById("c").open = true;
    doc.getElementById("a").open = true;
    const first = openIds(w);
    doc.getElementById("b").open = true;
    return { first, second: openIds(w) };
  });

  differential("summary activation: clicking a closed summary closes the open details in its group", (w) => {
    w.document.body.innerHTML = GROUP;
    w.document.getElementById("sa").click();
    const first = openIds(w);
    w.document.getElementById("sb").click();
    return { first, second: openIds(w) };
  });

  differential("an empty name is not a group: details without a name never close each other", (w) => {
    w.document.body.innerHTML = "<details id=a name=''></details><details id=b></details><details id=c></details>";
    for (const id of ["a", "b", "c"]) w.document.getElementById(id).open = true;
    return openIds(w);
  });

  differential("names compare case-sensitively", (w) => {
    w.document.body.innerHTML = "<details id=a name=G></details><details id=b name=g></details>";
    w.document.getElementById("a").open = true;
    w.document.getElementById("b").open = true;
    return openIds(w);
  });

  differential("attribute change steps: joining an open group by setting name closes the changed details", (w) => {
    w.document.body.innerHTML = "<details id=a name=g open></details><details id=b open></details>";
    w.document.getElementById("b").name = "g";
    return openIds(w);
  });

  differential(
    "insertion steps: inserting an open details into a group that has one open closes the inserted one",
    (w) => {
      w.document.body.innerHTML = "<details id=a name=g open></details>";
      const b = w.document.createElement("details");
      b.id = "b";
      b.name = "g";
      b.open = true;
      w.document.body.append(b);
      return openIds(w);
    },
  );

  differential("parsing several open details in one group keeps only the first open", (w) => {
    w.document.body.innerHTML = "<details id=a name=g open></details><details id=b name=g open></details>";
    return openIds(w);
  });

  differential("details name group: details in different trees do not close each other", (w) => {
    w.document.body.innerHTML = "<details id=a name=g open></details>";
    const detached = w.document.createElement("details");
    detached.name = "g";
    detached.open = true;
    return { connected: openIds(w), detached: detached.open };
  });

  differentialAsync("toggle events fire for the details that opened and the one closed for it", async (w) => {
    w.document.body.innerHTML = GROUP;
    const log: string[] = [];
    w.document.addEventListener("toggle", (e: AnyWindow) => log.push(`${e.target.id}:${e.newState}`), true);
    w.document.getElementById("a").open = true;
    await new Promise((resolve) => w.setTimeout(resolve, 0));
    w.document.getElementById("b").open = true;
    await new Promise((resolve) => w.setTimeout(resolve, 0));
    return log.toSorted();
  });

  // The attribute change steps "also run when an attribute or element is inserted via the parser":
  // a parsed `open` queues a toggle event like `details.open = true` does.
  const PARSED: [string, (w: AnyWindow) => AnyWindow][] = [
    [
      "innerHTML on a connected element",
      (w) => {
        w.document.body.innerHTML = "<details id=d open></details>";
        return w.document.getElementById("d");
      },
    ],
    [
      "innerHTML on a detached element",
      (w) => {
        const div = w.document.createElement("div");
        div.innerHTML = "<details id=d open></details>";
        return div.firstChild;
      },
    ],
    [
      "insertAdjacentHTML",
      (w) => {
        w.document.body.insertAdjacentHTML("beforeend", "<details id=d open></details>");
        return w.document.getElementById("d");
      },
    ],
    [
      "template content appended to the document",
      (w) => {
        const t = w.document.createElement("template");
        t.innerHTML = "<details id=d open></details>";
        const d = t.content.firstChild;
        w.document.body.append(t.content);
        return d;
      },
    ],
    [
      "a parsed group keeps the first open and toggles the rest closed",
      (w) => {
        w.document.body.innerHTML = "<details id=a name=g open></details><details id=d name=g open></details>";
        return w.document.getElementById("d");
      },
    ],
  ];
  for (const [how, parse] of PARSED) {
    differentialAsync(`parser-created open details queue a toggle event: ${how}`, async (w) => {
      const d = parse(w);
      const log: string[] = [];
      d.addEventListener("toggle", (e: AnyWindow) => log.push(`${e.oldState}->${e.newState}`));
      await new Promise((resolve) => w.setTimeout(resolve, 0));
      return { open: d.open, log };
    });
  }
});
