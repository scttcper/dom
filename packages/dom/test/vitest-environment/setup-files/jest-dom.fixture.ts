import { expect, test } from "vitest";

test("setupFiles respects the testingLibrary option", () => {
  const assertion = expect(null);
  assertion.not.toBeInTheDocument();
  // Only @ctrl/dom's jest-dom has this one.
  expect("toMatchAriaSnapshot" in assertion).toBe(process.env.FIXTURE_TESTING_LIBRARY !== "0");
});
