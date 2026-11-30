/**
 * React Suspense with act: https://react.dev/reference/react/Suspense
 * https://react.dev/reference/react/act
 * React emits its suspended-act warning once per module instance. Keep the default case
 * in a separate test file so neither case can consume the other's warning.
 */
import { describe, expect, test, vi } from "vitest";
import { Suspense, use } from "react";
import { configure, getConfig, render, screen } from "@ctrl/dom/react";

describe("Suspense and act (https://react.dev/reference/react/act)", () => {
  test("opting out of suspended work release emits React's warning and leaves the fallback", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { releaseSuspendedWork } = getConfig();
    configure({ releaseSuspendedWork: false });
    try {
      const { promise, resolve } = Promise.withResolvers<string>();
      function Reader() {
        return <p>{use(promise)}</p>;
      }
      render(
        <Suspense fallback="fallback">
          <Reader />
        </Suspense>,
      );
      resolve("resolved");
      await new Promise((done) => setTimeout(done, 50));
      expect(error).toHaveBeenCalledWith(expect.stringContaining("A component suspended inside an `act` scope"));
      expect(screen.getByText("fallback")).toBeInTheDocument();
      expect(screen.queryByText("resolved")).not.toBeInTheDocument();
    } finally {
      configure({ releaseSuspendedWork });
      error.mockRestore();
    }
  });
});
