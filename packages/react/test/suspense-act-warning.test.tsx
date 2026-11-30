/**
 * React Suspense with act: https://react.dev/reference/react/Suspense
 * https://react.dev/reference/react/act
 * React emits its suspended-act warning once per module instance. Keep the opt-out case
 * in a separate test file so neither case can consume the other's warning.
 */
import { describe, expect, test, vi } from "vitest";
import { Suspense, use } from "react";
import { render, screen } from "@ctrl/dom/react";

describe("Suspense and act (https://react.dev/reference/react/act)", () => {
  test("render releases suspended work without an act warning", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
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
      await new Promise<void>((done) => setImmediate(done));
      expect(error).not.toHaveBeenCalled();
      resolve("done");
      expect(await screen.findByText("done")).toBeInTheDocument();
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
