/**
 * Radio button groups, differential against jsdom: each scenario runs on both, and every radio's
 * checkedness (and recorded validity) must agree.
 *
 * Spec: HTML §4.10.5.1.18 Radio Button state.
 *   radio button group     https://html.spec.whatwg.org/#radio-button-group
 *   insertion steps        https://html.spec.whatwg.org/#the-input-element:html-element-insertion-steps
 *   setting checkedness    https://html.spec.whatwg.org/#concept-fe-checked
 *   valueMissing (radio)   https://html.spec.whatwg.org/#radio-button-state-(type=radio):suffering-from-being-missing
 *
 * A connected radio finds its group in Document[$radios] (by name, kept by the input's connected,
 * disconnected and name/type change steps) instead of walking the tree. An inserted subtree runs
 * every node's insertion steps with the whole subtree in place, so its first checked radio in tree
 * order must win over later ones that reach the index after it.
 */
import { describe, expect, test } from "vitest";
import { JSDOM } from "jsdom";
import { createWindow } from "@ctrl/dom";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = any;

type Scenario = (d: Doc, recordCheckedness: () => void) => void;

const scenarios: Record<string, Scenario> = {
  "insert subtree, two checked": (d) => {
    const div = d.createElement("div");
    div.innerHTML = "<input type=radio name=a checked id=x1><span><input type=radio name=a checked id=x2></span>";
    d.body.innerHTML = "<input type=radio name=a checked id=p>";
    d.body.append(div);
  },
  "insert fragment, two top-level checked": (d) => {
    d.body.innerHTML = "<input type=radio name=a checked id=p>";
    const f = d.createDocumentFragment();
    for (const id of ["f1", "f2"]) {
      const r = d.createElement("input");
      r.type = "radio";
      r.name = "a";
      r.id = id;
      r.checked = true;
      f.append(r);
    }
    d.body.append(f);
  },
  "insert unchecked then checked": (d) => {
    d.body.innerHTML = "<input type=radio name=a checked id=p>";
    const div = d.createElement("div");
    div.innerHTML = "<input type=radio name=a id=u><input type=radio name=a checked id=c>";
    d.body.append(div);
  },
  "insert into form vs outside": (d) => {
    d.body.innerHTML =
      "<form id=f><input type=radio name=a checked id=in></form><input type=radio name=a checked id=out>";
    const div = d.createElement("div");
    div.innerHTML = "<input type=radio name=a checked id=new>";
    d.getElementById("f").append(div);
  },
  "changing the form attribute immediately unchecks the peer in the new group": (d, recordCheckedness) => {
    d.body.innerHTML =
      "<form id=f></form><input type=radio name=a form=f checked id=fa><input type=radio name=a checked id=nf>";
    d.getElementById("nf").setAttribute("form", "f");
    recordCheckedness();
    d.getElementById("fa").checked = true;
  },
  "changing the name immediately unchecks the peer in the new group": (d, recordCheckedness) => {
    d.body.innerHTML = "<input type=radio name=a checked id=a1><input type=radio name=b checked id=b1>";
    d.getElementById("b1").name = "a";
    recordCheckedness();
    d.getElementById("a1").name = "";
    d.getElementById("a1").checked = true;
    d.getElementById("b1").checked = true;
  },
  "changing to radio immediately unchecks the peer in the new group": (d, recordCheckedness) => {
    d.body.innerHTML = "<input type=radio name=a checked id=r><input type=checkbox name=a checked id=c>";
    d.getElementById("c").type = "radio";
    recordCheckedness();
    d.getElementById("r").type = "text";
    d.getElementById("r").type = "radio";
    d.getElementById("r").checked = true;
  },
  "insert two checked radios while the form's control list is current": (d, recordCheckedness) => {
    d.body.innerHTML =
      "<form id=f><input type=radio name=a checked id=p></form>" + "<form><input type=radio name=a></form>".repeat(4);
    const div = d.createElement("div");
    div.innerHTML = "<input type=radio name=a checked id=x1><span><input type=radio name=a checked id=x2></span>";
    const form = d.getElementById("f");
    form.checkValidity();
    form.append(div);
    recordCheckedness();
    form.checkValidity();
    d.getElementById("p").checked = true;
  },
  "remove and reinsert": (d) => {
    d.body.innerHTML = "<input type=radio name=a checked id=r1><div id=box><input type=radio name=a id=r2></div>";
    const r1 = d.getElementById("r1");
    r1.remove();
    d.getElementById("r2").checked = true;
    d.getElementById("box").append(r1);
  },
  "detached group": (d) => {
    const div = d.createElement("div");
    div.innerHTML = "<input type=radio name=a id=d1><input type=radio name=a id=d2>";
    d.body.innerHTML = "<input type=radio name=a checked id=p>";
    div.firstChild.checked = true;
    div.lastChild.checked = true;
    d.body.append(div);
  },
  "shadow tree group": (d) => {
    d.body.innerHTML = "<input type=radio name=a checked id=p><div id=h></div>";
    const sr = d.getElementById("h").attachShadow({ mode: "open" });
    sr.innerHTML = "<input type=radio name=a checked><input type=radio name=a checked>";
    sr.lastChild.checked = true;
  },
  "nested insert, checked deep first": (d) => {
    d.body.innerHTML = "";
    const div = d.createElement("div");
    div.innerHTML =
      "<section><input type=radio name=a checked id=deep></section><input type=radio name=a checked id=after>";
    d.body.append(div);
  },
  "validity after insert": (d) => {
    d.body.innerHTML = "<input type=radio name=q required id=q1>";
    const div = d.createElement("div");
    div.innerHTML = "<input type=radio name=q id=q2>";
    d.body.append(div);
    d.getElementById("q2").setAttribute("data-valid", String(d.getElementById("q1").validity.valid));
    d.getElementById("q2").checked = true;
    d.getElementById("q1").setAttribute("data-valid", String(d.getElementById("q1").validity.valid));
  },
};
// Many forms reusing a few names, edited at random: a group is found through its form's control
// list or through the name index, whichever is shorter, and the list may be stale or missing.
function mulberry32(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) | 0;
  };
}

const randomEdits =
  (seed: number): Scenario =>
  (d, recordCheckedness) => {
    const random = mulberry32(seed);
    const pick = <T>(from: T[]): T => from[random(from.length)];
    const forms = Array.from({ length: 6 }, (_, i) => Object.assign(d.createElement("form"), { id: `f${i}` }));
    const radios = Array.from({ length: 24 }, (_, i) =>
      Object.assign(d.createElement("input"), { type: "radio", name: pick(["a", "a", "b"]), id: `r${i}` }),
    );
    d.body.append(...forms);
    for (const radio of radios) pick([d.body, ...forms, ...forms]).append(radio);
    const edits: (() => void)[] = [
      () => (pick(radios).checked = true),
      () => (pick(radios).checked = true),
      () => pick(radios).click(),
      () => (pick(radios).checked = false),
      () => pick(radios).toggleAttribute("checked"),
      () => pick(radios).toggleAttribute("required"),
      () => (pick(radios).name = pick(["a", "b"])),
      () => (pick(radios).type = pick(["radio", "radio", "checkbox"])),
      () => pick(radios).setAttribute("form", pick(forms).id),
      () => pick(radios).removeAttribute("form"),
      () => (pick(forms).id = `f${random(6)}`),
      () => pick(forms).append(pick(radios)),
      () => pick(radios).remove(),
      () => {
        // Several checked radios of one name arrive together.
        const box = d.createElement("div");
        for (let i = 0; i < 3; i++) box.append(Object.assign(pick(radios), { checked: true }));
        pick(forms).prepend(box);
      },
      () => {
        const form = pick(forms);
        form.remove();
        d.body.append(form);
      },
      // Leaves the control lists current for the edits that follow, until a tree edit.
      () => forms.forEach((form) => form.checkValidity()),
      () => forms.forEach((form) => form.elements.length),
    ];
    for (let step = 0; step < 150; step++) {
      pick(edits)();
      recordCheckedness();
      for (const radio of random(4) === 0 ? radios : []) radio.dataset.valid = String(!radio.validity.valueMissing);
    }
  };
for (let seed = 1; seed <= 20; seed++) scenarios[`150 random edits, seed ${seed}`] = randomEdits(seed);

const state = (d: Doc) => {
  const out: string[] = [];
  const walk = (r: Doc) => {
    for (const el of r.querySelectorAll("input"))
      out.push(`${el.id || "?"}:${el.checked ? 1 : 0}${el.dataset.valid ? "v" + el.dataset.valid : ""}`);
    for (const h of r.querySelectorAll("*")) if (h.shadowRoot) walk(h.shadowRoot);
  };
  walk(d);
  return out.join(" ");
};

describe("radio button group — https://html.spec.whatwg.org/#radio-button-group (differential: jsdom)", () => {
  for (const [name, run] of Object.entries(scenarios)) {
    test(name, () => {
      const jsdom = new JSDOM("<!doctype html><body></body>").window;
      const ours = createWindow({ url: "http://localhost/" });
      const checkedness = (doc: Doc) => {
        const snapshots: string[] = [];
        run(doc, () => snapshots.push(state(doc)));
        snapshots.push(state(doc));
        return snapshots;
      };
      try {
        expect(checkedness(ours.document)).toEqual(checkedness(jsdom.document));
      } finally {
        ours.close();
        jsdom.close();
      }
    });
  }
});
