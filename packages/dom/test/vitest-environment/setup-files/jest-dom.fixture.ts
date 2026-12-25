import { expect, test } from "vitest";

test("setupFiles registered @ctrl/dom's jest-dom matchers", () => {
  const assertion = expect(null);
  assertion.not.toBeInTheDocument();
  // Only @ctrl/dom's jest-dom has this one.
  expect(assertion.toMatchAriaSnapshot).toBeTypeOf("function");
});
