// (d) node:test, `node --test dist.test.ts`: the packed @ctrl/dom's dist/ as files, as
// packages/dom/scripts/postbuild.ts leaves it. The bundles reach their sibling members by relative
// path, so neither Node nor a Jest resolver that drops `exports` has to resolve `@ctrl/dom/*` from
// inside the package.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dist = join(dirname(fileURLToPath(import.meta.resolve("@ctrl/dom/package.json"))), "dist");
const bundles = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && /\.c?js$/.test(e.name))
  .map((e) => join(e.parentPath, e.name));
const read = (file: string) => readFileSync(file, "utf8");

const SELF_REFERENCES = [
  // `from"@ctrl/dom/aria"`, `import"@ctrl/dom"`, `import("@ctrl/dom/aria")`.
  [".js", "import", /\b(?:from|import)\s*\(?\s*(["'`])@ctrl\/dom(?:\/[\w-]+)*\1/],
  // `require("@ctrl/dom/internal")`, also as a bundler's `__require(...)`.
  [".cjs", "require", /require\(\s*(["'`])@ctrl\/dom(?:\/[\w-]+)*\1/],
] as const;

for (const [extension, kind, bare] of SELF_REFERENCES) {
  test(`no ${extension} bundle ${kind}s @ctrl/dom by name`, () => {
    const files = bundles.filter((file) => file.endsWith(extension));
    assert.notEqual(files.length, 0);
    const offenders = files.filter((file) => bare.test(read(file))).map((file) => relative(dist, file));
    assert.deepEqual(offenders, []);
  });
}
