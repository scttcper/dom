// The README's Vitest setup: `ctrlDom()` routes @testing-library/* to @ctrl/dom
// (vitest.plugin.config.ts).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import ReactDOMClient from "react-dom/client";
import { expect, test, vi } from "vitest";
import { Signup } from "./app.tsx";
import { expectSingleDom } from "./single-dom.ts";

test("a spy on the react-dom/client default import sees render() create the root", () => {
  using createRoot = vi.spyOn(ReactDOMClient, "createRoot");
  const { container } = render(<div />);
  expect(createRoot).toHaveBeenCalledTimes(1);
  expect(createRoot.mock.calls[0]?.[0]).toBe(container);
});

test("render, type, click, assert", async () => {
  expectSingleDom();
  const user = userEvent.setup();
  render(<Signup />);
  const button = screen.getByRole("button", { name: "Sign up" });
  expect(button).toBeDisabled();
  await user.type(screen.getByLabelText("Name"), "Ada");
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Ada");
  await user.click(screen.getByRole("checkbox", { name: "Subscribe" }));
  expect(screen.getByRole("checkbox")).toBeChecked();
  await user.click(button);
  expect(await screen.findByRole("status")).toHaveTextContent("Welcome, Ada!");
  expect(screen.getByRole("status")).toBeInTheDocument();
});
