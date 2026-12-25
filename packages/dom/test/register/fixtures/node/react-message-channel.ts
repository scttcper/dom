// React's scheduler on MessageChannel, its choice where setImmediate is missing (jsdom under Jest,
// browsers): prints the order of a time-sliced transition, effects, timers and queries as JSON.
import { createElement as h, startTransition, useEffect, useState } from "react";

Reflect.deleteProperty(globalThis, "setImmediate");
let posts = 0;
const { postMessage } = MessagePort.prototype;
MessagePort.prototype.postMessage = function (this: MessagePort, ...args: [unknown]) {
  posts++;
  return postMessage.apply(this, args);
};
// After the deletion: the scheduler picks its way to yield when it is first loaded.
const { screen, waitFor } = await import("@ctrl/dom/testing-library");
const { createRoot } = await import("react-dom/client");
const { default: userEvent } = await import("@ctrl/dom/user-event");

const realNow = () => Number(process.hrtime.bigint()) / 1e6;
const log: string[] = [];

function Row({ n }: { n: number }) {
  // Two rows overrun the scheduler's 5 ms slice.
  const start = realNow();
  while (realNow() - start < 3);
  return h("li", null, `row ${n}`);
}

function App() {
  const [rows, setRows] = useState(0);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    log.push(`effect: ${rows} rows`);
  }, [rows]);
  const load = () => {
    startTransition(() => setRows(20));
    setTimeout(() => {
      log.push("timer");
      setSaved(true);
    }, 900);
    log.push("clicked");
  };
  return h(
    "div",
    null,
    h("button", { type: "button", onClick: load }, "Load"),
    h("ul", null, ...Array.from({ length: rows }, (_, n) => h(Row, { key: n, n }))),
    saved && h("p", null, "Saved"),
  );
}

const skippedBefore = performance.now() - realNow();
createRoot(document.body.appendChild(document.createElement("div"))).render(h(App));
const button = await screen.findByRole("button");
await userEvent.click(button);
await waitFor(() => screen.getByText("row 19"));
await screen.findByText("Saved");
log.push("found saved");
const skipped = performance.now() - realNow() - skippedBefore;
console.log(JSON.stringify({ log, posts, skipped }));
process.exit();
