// (d) node:test, `node --test dist.test.ts`: the packed @ctrl/dom's dist/ as files, as
// packages/dom/scripts/postbuild.ts leaves it. The bundles reach their sibling members by relative
// path, so neither Node nor a Jest resolver that drops `exports` has to resolve `@ctrl/dom/*` from
// inside the package. The DOM chunk hands registerDomNamespace a plain object rather than
// rolldown's namespace of getter closures, with the same bindings: the window's interface objects
// and every interface's class string come from that object.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as dom from "@ctrl/dom";

const dist = join(dirname(fileURLToPath(import.meta.resolve("@ctrl/dom/package.json"))), "dist");
const bundles = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && /\.c?js$/.test(e.name))
  .map((e) => join(e.parentPath, e.name));
const read = (file: string) => readFileSync(file, "utf8");

// Any subpath, dotted ones (`@ctrl/dom/react/pure.js`, `@ctrl/dom/package.json`) included.
const SELF_REFERENCES = [
  // `from"@ctrl/dom/aria"`, `import"@ctrl/dom"`, `import("@ctrl/dom/aria")`.
  [".js", "import", /\b(?:from|import)\s*\(?\s*(["'`])@ctrl\/dom(?:\/[^"'`\s]*)?\1/],
  // `require("@ctrl/dom/internal")`, also as a bundler's `__require(...)`.
  [".cjs", "require", /require\(\s*(["'`])@ctrl\/dom(?:\/[^"'`\s]*)?\1/],
] as const;

for (const [extension, kind, bare] of SELF_REFERENCES) {
  test(`no ${extension} bundle ${kind}s @ctrl/dom by name`, () => {
    const files = bundles.filter((file) => file.endsWith(extension));
    assert.notEqual(files.length, 0);
    const offenders = files.filter((file) => bare.test(read(file))).map((file) => relative(dist, file));
    assert.deepEqual(offenders, []);
  });
}

test("no .js bundle imports react-dom/client via ESM (avoids cjs-module-lexer on 1.2 MB bundle)", () => {
  const esmImport = /\b(?:from|import)\s*\(?\s*(["'`])react-dom\/client\1/;
  const offenders = bundles
    .filter((file) => file.endsWith(".js") && esmImport.test(read(file)))
    .map((file) => relative(dist, file));
  assert.deepEqual(offenders, []);
});

test("the DOM chunk passes registerDomNamespace a plain object and exports a plain object literal (no getter closures)", () => {
  const domChunks = bundles.filter((file) => read(file).includes("function registerDomNamespace("));
  assert.equal(domChunks.length, 1);
  const code = read(domChunks[0]);
  assert.match(
    code,
    /(?:var ([\w$]+)=\{__proto__:null,[\w$:,]+\};registerDomNamespace\(\1\)|registerDomNamespace\(\{__proto__:null,[\w$:,]+\}\))/,
  );
  assert.equal(code.includes('Object.defineProperty(exports,"'), false);
});

// Exported but installed on the global only by installGlobals (window/interfaces.ts NOT_ON_WINDOW).
const NOT_ON_WINDOW = new Set(["ResizeObserver", "ResizeObserverEntry", "ResizeObserverSize"]);
const interfaceObjects = Object.entries(dom).filter(
  ([name, value]) =>
    /^[A-Z]/.test(name) &&
    !NOT_ON_WINDOW.has(name) &&
    (typeof value === "function" || (typeof value === "object" && value !== null)),
);

test("every exported interface object is the window's (https://webidl.spec.whatwg.org/#es-interfaces)", () => {
  const window = dom.createWindow({ compat: "modern" });
  const different = interfaceObjects
    .filter(([name, value]) => (window as unknown as Record<string, unknown>)[name] !== value)
    .map(([name]) => name);
  window.close();
  assert.ok(interfaceObjects.length > 200);
  assert.deepEqual(different, []);
});

// Not on the window, so the test above skips them; installGlobals reads them from the same object.
for (const name of NOT_ON_WINDOW) {
  test(`installGlobals exposes the exported ${name} under compat "modern"`, () => {
    const window = dom.createWindow({ compat: "modern" });
    const target: Record<string, unknown> = {};
    const uninstall = dom.installGlobals(window, target);
    const exposed = target[name];
    uninstall();
    window.close();
    assert.equal(exposed, (dom as unknown as Record<string, unknown>)[name]);
  });
}

test("every exported interface's prototype has its own name as class string (https://webidl.spec.whatwg.org/#dfn-class-string)", () => {
  // Aliases (SVGRect, WebKitCSSMatrix) and legacy factories (Audio, Image) name another interface.
  const classes = interfaceObjects.filter(
    ([name, C]) => typeof C === "function" && C.name === name && C.prototype?.constructor === C,
  );
  const tags = classes.map(([, C]) => Object.prototype.toString.call(Object.create(C.prototype)).slice(8, -1));
  assert.ok(classes.length > 200);
  assert.deepEqual(
    tags,
    classes.map(([name]) => name),
  );
});
