// The README's Jest setup under native ESM (`--experimental-vm-modules`). The preset maps
// @testing-library/* to @ctrl/dom's CommonJS builds, and Jest hands an ES module importing CommonJS
// the whole `module.exports` as its default export (ignoring `__esModule`, as Node does). Stock
// @testing-library/user-event's `exports` give an import its ES module, so the default import must
// be the API here too, with `require()` keeping stock's CommonJS shape.
import user, { PointerEventsCheckLevel, userEvent } from "@testing-library/user-event";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

test("the default import is the API, as stock's ES module's", () => {
  expect(user).toBe(userEvent);
  expect(typeof user.click).toBe("function");
  expect(PointerEventsCheckLevel.Never).toBe(0);
});

test("require() has stock's CommonJS shape: .default, .userEvent, .PointerEventsCheckLevel", () => {
  const cjs = require("@testing-library/user-event");
  expect(cjs.default).toBe(userEvent);
  expect(cjs.userEvent).toBe(userEvent);
  expect(cjs.PointerEventsCheckLevel).toBe(PointerEventsCheckLevel);
});
