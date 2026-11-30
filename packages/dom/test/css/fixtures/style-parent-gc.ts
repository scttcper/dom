// Keep the children alive through GC, with no style read after they leave their old parents.
import { createWindow, type Window } from "@ctrl/dom";
import { setImmediate } from "node:timers/promises";

const target = createWindow();
function move(source: Window) {
  const parent = source.document.createElement("div");
  parent.setAttribute("style", "--a:red");
  const child = parent.appendChild(source.document.createElement("span"));
  child.setAttribute("style", "color:var(--a)");
  void source.getComputedStyle(child).color;
  target.document.body!.appendChild(child);
  return new WeakRef(parent);
}
function adopt() {
  const source = createWindow();
  const oldDocument = new WeakRef(source.document);
  const adoptedParent = move(source);
  source.close();
  return { oldDocument, adoptedParent };
}

const {oldDocument, adoptedParent} = adopt();
const detachedParent = move(target);
for (let i = 0; i < 5; i++) {
  await setImmediate();
  globalThis.gc!();
}
console.log(JSON.stringify({
  oldDocument: !!oldDocument.deref(),
  adoptedParent: !!adoptedParent.deref(),
  detachedParent: !!detachedParent.deref(),
  children: target.document.body!.children.length,
}));
target.close();
