// (c) `.js` file subpaths under `ctrlDom()`: stock @testing-library/react has no `exports`, so
// `@testing-library/react/pure.js` resolves there (@mui/internal-test-utils, which Base UI's tests
// use, imports it). The plugin's alias sends it to `@ctrl/dom/react/pure.js`, which @ctrl/dom
// exports too, as the same module as `@ctrl/dom/react/pure`.
import { render, screen } from "@testing-library/react/pure.js";
import * as pure from "@ctrl/dom/react/pure";
import * as pureJs from "@ctrl/dom/react/pure.js";
import { expect, test } from "vitest";
import { expectSingleDom } from "./single-dom.ts";

test("@testing-library/react/pure.js and @ctrl/dom/react/pure.js are @ctrl/dom/react/pure", () => {
  expectSingleDom();
  expect(render).toBe(pure.render);
  expect(pureJs.render).toBe(pure.render);
  render(<p>pure</p>);
  expect(screen.getByText("pure").tagName).toBe("P");
});
