/**
 * WPT accname manual tests, run differentially.
 *
 * Spec: Accessible Name and Description Computation
 *   https://w3c.github.io/accname/#computation-steps
 *   https://w3c.github.io/accname/#mapping_additional_nd_description
 *
 * Fixtures: web-platform-tests `accname/*-manual.html` (BSD-3-Clause) at the commit
 * dom-accessibility-api pins as its `tests/wpt` submodule
 * (5203cae896dc55f9835769137af5208b5a2f2bad), extracted by scripts/extract-wpt-accname.cjs
 * into test/wpt/accname.json. Original harness:
 * https://github.com/eps1lon/dom-accessibility-api/tree/main/tests/wpt-jsdom
 *
 * For every case @ctrl/dom/aria on @ctrl/dom must produce exactly what dom-accessibility-api
 * 0.5.16 produces on jsdom (the observable behavior Testing Library users rely on). Whether
 * that matches the WPT expectation is reported separately: upstream itself fails some cases
 * (see tests/wpt-jsdom/to-run.yaml upstream), so it is informational only.
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, test } from "vitest";
import { computeAccessibleDescription, computeAccessibleName } from "@ctrl/dom/aria";
import { loadOracle, withCtrlDom, withJsdom } from "./helpers.ts";
import { AUTHOR_STYLES_SUPPORTED } from "../src/style.ts";

interface Case {
  file: string;
  kind: "name" | "description";
  html: string;
  element: string;
  expected: string;
}

const cases: Case[] = JSON.parse(readFileSync(new URL("./wpt/accname.json", import.meta.url), "utf8"));
const O = loadOracle();

/* eslint-disable @typescript-eslint/no-explicit-any */
function upstream(c: Case): string {
  return withJsdom(c.html, ({ document }) => {
    const el = document.getElementById(c.element);
    return c.kind === "name" ? O.daa05.computeAccessibleName(el) : O.daa05.computeAccessibleDescription(el);
  });
}

function ours(c: Case): string {
  return withCtrlDom(c.html, ({ document }) => {
    const el = document.getElementById(c.element)!;
    return c.kind === "name" ? computeAccessibleName(el) : computeAccessibleDescription(el);
  });
}

describe("WPT accname — https://w3c.github.io/accname/#computation-steps", () => {
  const specResults = new Map<string, boolean>();

  for (const c of cases) {
    // These cases need author stylesheet support when a rule hides content.
    const needsAuthorStyles = /<style[\s\S]*?(display|visibility)[\s\S]*?<\/style>/.test(c.html);
    test.skipIf(needsAuthorStyles && !AUTHOR_STYLES_SUPPORTED)(
      `${c.file}: ${c.kind} equals dom-accessibility-api@0.5.16 on jsdom`,
      () => {
        const expected = upstream(c);
        const actual = ours(c);
        specResults.set(c.file, actual === c.expected);
        expect(actual).toBe(expected);
      },
    );
  }

  test("spec conformance report has WPT fixtures", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  afterAll(() => {
    if (!process.env.WPT_REPORT || specResults.size === 0) return;
    const matching = [...specResults.values()].filter(Boolean).length;
    console.info(`WPT accname: ${matching}/${specResults.size} match the spec expectation`);
  });
});
