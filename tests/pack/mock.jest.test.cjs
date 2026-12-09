// The CommonJS build loads react-dom/client through `createRequire`, which Jest's `node:module`
// answers from its own registry: a `jest.mock("react-dom/client")` reaches render(), as it does
// stock @testing-library/react's `require("react-dom/client")`.
"use strict";
jest.mock("react-dom/client", () => {
  const actual = jest.requireActual("react-dom/client");
  return { ...actual, createRoot: jest.fn(actual.createRoot) };
});
const { createRoot } = require("react-dom/client");
const { render, screen } = require("@testing-library/react");
const { Signup, h } = require("./app.cjs");

test("render() creates its root with the mocked react-dom/client", () => {
  render(h(Signup));
  expect(createRoot).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Sign up" })).toBeDisabled();
});
