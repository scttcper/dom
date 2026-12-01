// (d4) native-ESM Jest (`node --experimental-vm-modules`) under `preset: "@ctrl/dom"`, which maps
// @testing-library/* to @ctrl/dom's CommonJS builds. Jest hands an ES module importing CommonJS
// the whole `module.exports` as its default export, ignoring `__esModule` (as Node does), while
// stock @testing-library/user-event's `exports` give an import its ES module: the default import
// must be the API there too, with `require()` keeping stock's CommonJS shape.
import user, { PointerEventsCheckLevel, userEvent } from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import { Signup, h } from "./app.cjs";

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

test("render, type, click, assert", async () => {
  render(h(Signup));
  const button = screen.getByRole("button", { name: "Sign up" });
  expect(button).toBeDisabled();
  await user.type(screen.getByLabelText("Name"), "Ada");
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Ada");
  await user.click(screen.getByRole("checkbox", { name: "Subscribe" }));
  expect(screen.getByRole("checkbox")).toBeChecked();
  await userEvent.setup().click(button);
  expect(await screen.findByRole("status")).toHaveTextContent("Welcome, Ada!");
});
