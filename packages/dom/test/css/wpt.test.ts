/**
 * Web Platform Tests: CSSOM.
 *
 * Specs:
 *   CSSOM — https://drafts.csswg.org/cssom/
 *     §6.1 CSSStyleSheet https://drafts.csswg.org/cssom/#the-cssstylesheet-interface
 *     §6.4 CSS rules https://drafts.csswg.org/cssom/#css-rules
 *     §6.6 CSSStyleDeclaration https://drafts.csswg.org/cssom/#the-cssstyledeclaration-interface
 *     §6.7 the CSS namespace (escape) https://drafts.csswg.org/cssom/#the-css-namespace
 *     §9 getComputedStyle https://drafts.csswg.org/cssom/#extensions-to-the-window-interface
 *
 * The .html files in ./wpt are unmodified copies from web-platform-tests/wpt@5203cae
 * (https://github.com/web-platform-tests/wpt/tree/master/css/cssom, 3-clause BSD), run through
 * the shared WPT harness for the fixtures with named-element globals and ./wpt-harness.ts
 * for the rest. Every subtest becomes a Vitest test. EXPECTED_FAILURES documents the known
 * failures and the runner checks that they still fail.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { runWPT, type SubtestResult } from "../wpt/harness.ts";
import { runWPT as runLegacyWPT } from "./wpt-harness.ts";

const dir = new URL("./wpt/", import.meta.url);

const CONSTRUCTABLE = "CSSStyleSheet-constructable.html";
const DETACHED_SUBTREE = "getComputedStyle-detached-subtree.html";
const NO_IMPORT_LOAD = "CSSStyleSheet.replaceSync should not trigger any loads from @import rules";
// These subtests were previously lost when a script aborted on a named element global.
const REQUIRED_SUBTESTS: Record<string, string[]> = {
  [CONSTRUCTABLE]: [
    "Adding non-constructed stylesheet to AdoptedStyleSheets is not allowed when the owner document of the stylesheet is in the same document tree as the AdoptedStyleSheets",
    "Adding non-constructed stylesheet to AdoptedStyleSheets is not allowed when the owner document of the stylesheet and the AdoptedStyleSheets are in different document trees",
  ],
  [DETACHED_SUBTREE]: [
    "getComputedStyle returns no style for element outside the flat tree",
    "getComputedStyle returns no style for descendant outside the flat tree",
    "getComputedStyle returns no style for shadow tree outside of flattened tree",
  ],
};

/** file → subtest name → reason. */
const DETACHED = "jsdom-compatible: detached elements still get computed values (docs/deviations.md)";
const NO_FLAT_TREE_CHECK = "computed style still returns values for elements outside the flat tree";
const EXPECTED_FAILURES: Record<string, Record<string, string>> = {
  [CONSTRUCTABLE]: {
    "Re-attaching shadow host with adopted stylesheets work": DETACHED,
    "Stylesheet constructed on iframe cannot be used in the main Document":
      "the shared CSSStyleSheet constructor uses the current document when called from iframe.contentWindow",
    [NO_IMPORT_LOAD]: "the comparison stylesheet link never loads because fetching is disabled",
    "Constructing a sheet with the default base URL uses the constructor document's base URL for CSS rules":
      "url() values are not resolved against the constructor document's base URL",
  },
  "cssstyledeclaration-csstext.html": {
    "Shorthands aren't serialized if there are other properties with different logical groups in between":
      "logical shorthands (margin-inline/block) are stored unexpanded",
    "Shorthands _are_ serialized if there are no other properties with different logical groups in between":
      "logical shorthands (margin-inline/block) are stored unexpanded",
  },
  "cssstyledeclaration-mutability.html": {
    "getComputedStyle's CSSStyleDeclaration is not mutable":
      "jsdom-compatible: named setters on computed declarations are ignored instead of throwing (setProperty does throw)",
  },
  "flex-serialization.html": {
    "Single value flex with non-CSS-wide value should serialize correctly.":
      "jsdom-compatible: `flex: 0` serializes as `0 1 0%`",
  },
  [DETACHED_SUBTREE]: {
    "getComputedStyle returns no style for detached element": DETACHED,
    "getComputedStyle returns no style for element in non-rendered iframe (display: none)": DETACHED,
    "getComputedStyle returns no style for element in non-rendered iframe (display: none) from iframe's window":
      DETACHED,
    "getComputedStyle returns no style for element outside the flat tree": NO_FLAT_TREE_CHECK,
    "getComputedStyle returns no style for descendant outside the flat tree": NO_FLAT_TREE_CHECK,
    "getComputedStyle returns no style for shadow tree outside of flattened tree": DETACHED,
  },
  "getComputedStyle-display-none-001.html": {
    "getComputedStyle gets invalidated in display: none subtrees due to inherited changes to an ancestor":
      "no named access on window (docs/deviations.md): `undisplayed` element id global",
    "getComputedStyle gets invalidated in display: none subtrees due to inherited changes to an ancestor shadow host":
      "no named access on window (docs/deviations.md): `host` element id global",
  },
  "getComputedStyle-pseudo.html": {
    "Resolution of width is correct for ::before and ::after pseudo-elements":
      "no layout: percentages are not resolved to used px values",
    "Resolution of width is correct for ::before and ::after pseudo-elements of display: contents elements":
      "no layout: percentages are not resolved to used px values",
  },
  "getComputedStyle-resolved-colors.html": {
    "The resolved value for 'box-shadow' is the used value":
      "box-shadow colors are not resolved (value kept as specified)",
  },
};

const files = readdirSync(dir)
  .filter((f) => f.endsWith(".html"))
  .sort();

const results = new Map<string, SubtestResult[]>();
for (const f of files) {
  const fixture = new URL(f, dir);
  if (Object.hasOwn(REQUIRED_SUBTESTS, f)) {
    results.set(
      f,
      await runWPT(`css/cssom/${f}`, {
        fixturePath: fileURLToPath(fixture),
        promiseTestTimeout: f === CONSTRUCTABLE ? 1000 : undefined,
      }),
    );
  } else {
    const subtests = await runLegacyWPT(readFileSync(fixture, "utf8"));
    results.set(
      f,
      subtests.map((r) => ({ ...r, status: r.status === "pass" ? "PASS" : "FAIL" })),
    );
  }
}

for (const f of files) {
  describe(`WPT css/cssom/${f} — https://github.com/web-platform-tests/wpt/blob/master/css/cssom/${f}`, () => {
    const subtests = results.get(f)!;
    test("file produced subtests", () => {
      expect(subtests.length).toBeGreaterThan(0);
    });
    const required = REQUIRED_SUBTESTS[f];
    if (required !== undefined) {
      test("subtests after named-element setup are registered", () => {
        for (const name of required) {
          expect(
            subtests.filter((r) => r.name === name),
            name,
          ).toHaveLength(1);
        }
      });
    }
    const seen = new Map<string, number>();
    for (const r of subtests) {
      const n = (seen.get(r.name) ?? 0) + 1;
      seen.set(r.name, n);
      const name = n === 1 ? r.name : `${r.name} (#${n})`;
      const reason = EXPECTED_FAILURES[f]?.[r.name];
      if (reason === undefined) {
        test(name, () => {
          expect(r.status, `${r.status}: ${r.message}`).toBe("PASS");
        });
      } else if (r.name === NO_IMPORT_LOAD) {
        test(name, () => {
          expect(r).toMatchObject({ status: "TIMEOUT", message: "promise_test timed out" });
        });
      } else if (required !== undefined) {
        test(name, () => {
          expect(r.status, reason).toBe("FAIL");
          expect(r.message, reason).toMatch(/^AssertionError:/);
        });
      } else {
        test(name, () => {
          expect(r.status, reason).toBe("FAIL");
        });
      }
    }
  });
}
