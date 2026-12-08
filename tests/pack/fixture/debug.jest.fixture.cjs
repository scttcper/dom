// (f2) expected to FAIL: CTRL_DOM_DEBUG=aria on a Jest project with `preset: "@ctrl/dom"`
// (jest.debug.config.cjs): @ctrl/dom-jest-environment appends the failure snapshot.
"use strict";
const { render, screen } = require("@testing-library/react");
const { Signup, h } = require("./app.cjs");

test("signs up", () => {
  render(h(Signup));
  expect(screen.getByRole("button", { name: "Sign up" })).toBeEnabled();
});
