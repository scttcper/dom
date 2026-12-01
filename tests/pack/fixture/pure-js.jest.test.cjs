// (d2) `.js` file subpaths under `preset: "@ctrl/dom"`: stock @testing-library/react has no
// `exports`, so `@testing-library/react/pure.js` resolves there (@mui/internal-test-utils imports
// it). The preset maps it like `/pure`, and `@ctrl/dom/react/pure.js` is exported too.
"use strict";
const { render, screen } = require("@testing-library/react/pure.js");
const pure = require("@ctrl/dom/react/pure");
const pureJs = require("@ctrl/dom/react/pure.js");
const dontCleanup = require("@testing-library/react/dont-cleanup-after-each.js");
const { h } = require("./app.cjs");

test("@testing-library/react/pure.js and @ctrl/dom/react/pure.js are @ctrl/dom/react/pure", () => {
  expect(render).toBe(pure.render);
  expect(pureJs.render).toBe(pure.render);
  expect(dontCleanup).toBe(require("@ctrl/dom/react/dont-cleanup-after-each"));
  render(h("p", null, "pure"));
  expect(screen.getByText("pure").tagName).toBe("P");
});
