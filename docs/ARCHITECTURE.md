# Architecture

`ctrl-dom` (`@ctrl/dom`) combines a DOM implementation with the Testing Library stack for testing
React components in Node.js:

```
@ctrl/dom/react               @testing-library/react           render, act, renderHook, cleanup
@ctrl/dom/user-event          @testing-library/user-event      pointer/keyboard simulation
@ctrl/dom/jest-dom            @testing-library/jest-dom        matchers for Vitest/Jest
@ctrl/dom/testing-library     @testing-library/dom             queries, waitFor, fireEvent, prettyDOM
@ctrl/dom/aria                aria-query + dom-accessibility-api  roles, names, states, visibility
@ctrl/dom                     jsdom / happy-dom                nodes, parser, selectors, css, events, window
@ctrl/dom/vitest-environment  Vitest environment + ctrlDom() plugin
@ctrl/dom/register            global window registration for node:test and Bun
@ctrl/dom-jest-environment    Jest environment (separate package)
@ctrl/sentry-tests            Sentry test reporter for Vitest and Jest (separate package)
```

Each package lives under `packages/<name>/`. Inside the workspace, the root `package.json` maps
`@ctrl/dom` and its subpaths directly to source files; `@ctrl/dom-jest-environment` and
`@ctrl/sentry-tests` are separate workspace packages.

Upper layers (`aria`, `testing-library`, `react`, `user-event`, `jest-dom`) import
`@ctrl/dom/internal` to walk `NodeImpl` records directly, compute roles with integer tag switches,
and query cached computed styles without going through public DOM getters. At the same time, the
public DOM surface supports stock `@testing-library/*` packages unmodified.

## Packaging

`pnpm build` (`scripts/release.ts`) assembles three publishable packages under `release/`:

- **`@ctrl/dom`**: core DOM plus subpaths (`/aria`, `/testing-library`, `/react`, `/user-event`,
  `/jest-dom`, `/vitest-environment`, `/vitest`, `/register`) and a generated Jest preset. Uses
  `docs/npm-readme.md` as its npm README.
- **`@ctrl/dom-jest-environment`**: Jest environment, kept separate so Vitest users don't pull in
  Jest dependencies.
- **`@ctrl/sentry-tests`**: standalone Vitest/Jest Sentry reporter, compatible with any DOM.

Vitest cannot resolve custom environment names from scoped packages (`vitest-environment-<name>`
must be unscoped), so `@ctrl/dom/vitest`'s `ctrlDom()` plugin resolves the environment by path and
handles `// @vitest-environment ctrl-dom` docblocks.

Built bundles keep cross-package imports as published self-references (`scripts/build.ts`) and
route `@ctrl/dom` and `@ctrl/dom/internal` through generated bridges that return the active
environment's DOM instance from the test global. That keeps `instanceof` checks and internal state
shared across Jest and Vitest VM contexts (falling back to loading the DOM directly when no
environment is active). `pnpm test:pack` verifies all three tarballs in a fresh project.

All three packages are released independently via semantic-release (`tools/release`, triggered by
`.github/workflows/release.yml`), scoped to commits touching each package's inputs, with
`@ctrl/dom-jest-environment` peer-depending on `^<latest @ctrl/dom>`.

## Why pure TypeScript

React drives the DOM through high-frequency small calls (`createElement`, `setAttribute`,
`appendChild`, property reads) and attaches fibers and props as expando properties on DOM objects.
Crossing a native Node-API boundary adds per-call overhead and string transcoding on every tiny
operation, while V8's JIT and rope/slice strings already outperform native/Wasm UTF-8 parsers on
DOM- and CSS-shaped workloads. Keeping the entire implementation in TypeScript also avoids
per-platform native binaries.

## Node layer (`packages/dom/src/nodes`)

### `NodeImpl`: single hidden class

Every public node wrapper (`HTMLDivElement`, `Text`, `Document`, etc.) owns one `NodeImpl` stored
at `node[$impl]`. All `NodeImpl` fields are initialized in the constructor (`nodes/NodeImpl.ts`) so
every node shares a single V8 hidden class. Walking wrappers directly goes megamorphic across
element subclasses, so all hot algorithms (tree mutation, traversal, selectors, ARIA, CSS,
serialization) operate on `NodeImpl`.

| Field | Meaning |
| --- | --- |
| `node` | Public wrapper |
| `type` | `nodeType` |
| `doc` | Owner `Document` wrapper (a `Document` points to itself) |
| `parent`, `first`, `last`, `prev`, `next` | Doubly linked child pointers |
| `childCount` | Direct child count |
| `flags` | `F_*` bitmask (`constants.ts`: connected, HTML, active hooks, etc.) |
| `tag` | Integer ID for known HTML tags (`tags.ts`), `0` otherwise |
| `name` | Local name / doctype name / PI target / attr local name |
| `ns`, `prefix` | Namespace and prefix |
| `attrs` | `AttrRecord[]` in attribute order, or `null` |
| `data` | `CharacterData` data or `Attr` value |
| `id` | Mirrored `id` attribute (`""` if absent) for the ID index and `#id` selectors |
| `classes` | Cached split class tokens (`null` when invalidated) |
| `cache` | Per-node `NodeCache` (`nodes/cache.ts`) for ARIA/CSS, or `null` |

Invariants: never add fields outside the constructor, never change a field's value type, and put
cold type-specific state on the wrapper (e.g. form control state on `HTMLInputElement`).

### Wrappers & memory layout

Internal wrapper fields use registered symbols from `packages/dom/src/keys.ts` (`this[$impl]`,
`this[$listeners]`, `doc[$version]`, etc., re-exported by `@ctrl/dom/internal`) rather than
`_`-prefixed string properties so `Object.keys`, `for...in`, and `JSON.stringify` see no internals.
Prototype hierarchy mirrors the DOM (`EventTarget → Node → Element → HTMLElement → HTML*Element`,
`CharacterData → Text/Comment`, `Document`, `DocumentFragment → ShadowRoot`, `DocumentType`,
`Attr`), with shared mixins installed from `nodes/mixins.ts`.

Per-node allocation rules:

- **Lazy wrapper objects:** rarely used fields (`childNodes`, `children`, `shadowRoot`, `style`,
  `classList`, `dataset`, `attributes`, listener storage) are `declare`d and assigned on first use
  rather than initialized to `null` in constructors.
- **Exact-size small lists:** attribute arrays and fragment child lists are allocated at exact size
  (`new Array(n)`) to avoid `push` backing-store slack. `AttrRecord` stores `localName`, `value`,
  and a `rare` slot for namespace/prefix/`Attr` wrapper.
- **Compact event listeners (`events/listeners.ts`):** targets with one event type store the
  listener list head directly; 2–4 types use a small array of pairs; larger targets index a single
  array by process-wide event type ID.
- **React-tracked form controls (`html/forms/control-state.ts`, `window/shared-accessors.ts`):**
  React defines own `value`/`checked` accessors on mounted `<input>`/`<textarea>` elements and a
  dev-mode `key` getter on props. Form control state is consolidated into a single `ControlState`
  object, and `installGlobals` wraps realm `Object.defineProperty` to share one accessor function
  pair across instances so V8 stays out of dictionary mode.

Interface objects are module-level singletons shared across all windows (constructors needing the
current window use `window/current.ts`). Module-level state must never retain a node, document, or
window across test files: caches are weak or attached to the document, and transient pointers are
cleared after each operation. To prevent V8's `Object.create(proto)` map cache from pinning the
first test file's realm onto shared prototypes, `window/isolation.ts` primes those maps from a
permanent realm (`tests/compat/test/leaks` verifies retention).

### Mutation algorithms (`nodes/tree.ts`, `nodes/attributes.ts`, `nodes/CharacterData.ts`)

All tree, attribute, and character-data edits go through these modules, which maintain:

- `F_CONNECTED` across inserted/removed subtrees;
- the document ID index (`Document[$ids]`);
- focus fixup (`Document[$focused]` cleared on disconnect);
- gated optional work: mutation records (`observers/queue.ts`) only when `activeObservers > 0` and
  `Document[$observed]` is set; slot assignment only when `Document[$shadowSeen]` is set; custom
  element hooks only when `Document[$customSeen]` is set (all sticky per document and carried on
  `adopt`);
- flagged element hooks (`F_CONNECT_HOOK`, `F_ATTR_HOOK`, `F_CHILDREN_HOOK`, plus `_cloningSteps`);
- version counters: `Document[$version]++` on every mutation and `Document[$styleVersion]++` on
  stylesheet changes. Computed style caches key off `Document[$version] - Document[$benign]`,
  skipping invalidation for style-irrelevant edits (e.g. non-empty text changes or unreferenced
  `aria-*`/`data-*` attributes; see `css/style-deps.ts`).

Parser and clone paths build detached trees with `appendDetached` / `appendAttributeDetached`
(skipping observers, hooks, and version bumps), invoking `_childrenChangedSteps()` on flagged
elements once parsed.

### Traversal (`nodes/traverse.ts`)

Allocation-free preorder walk: `for (let n = root.first; n !== null; n = nextInTree(n, root))`.

## Subsystem contracts

| Area | Directory | Key entry points |
| --- | --- | --- |
| HTML parser | `dom/src/parser` | `parseFragment(html, contextImpl)`, `parseDocument(html, doc)` |
| Serializer | `dom/src/serializer` | `serializeChildren(impl)`, `serializeNode(impl)` |
| Selectors | `dom/src/selectors` | `querySelector`, `querySelectorAll`, `matches`, `closest`, compiled matcher API for CSS |
| CSS | `dom/src/css` | `CSSStyleDeclaration`, `getComputedStyle`, and `css/internal.ts` fast reads (`computedValue`, `isDisplayNone`, `isVisibilityHidden`, `pointerEventsNone`, `hasAuthorStyles`) |
| Events | `dom/src/events` | `EventTarget`, `Event` subclasses, `dispatch(target, event)`, `_getTheParent` hook |
| HTML elements | `dom/src/html` | Element classes, `registry.ts` (`setElementClassLookup`), forms, focus (`Document[$focused]`), constraint validation |
| Window | `dom/src/window` | `createWindow(options)`, `Window`, timers/virtual clock, `location`, `installGlobals`/`uninstallGlobals` |
| Observers | `dom/src/observers` | `MutationObserver` (`queue.ts`), `ResizeObserver` (`layout: "lite"` or no-op), `IntersectionObserver` stub |
| Collections | `dom/src/collections` | `NodeList`, `HTMLCollection`, `DOMTokenList`, `NamedNodeMap`, `DOMStringMap` |
| ARIA | `packages/aria` | `getRole`, `getImplicitRole`, `computeAccessibleName`, `computeAccessibleDescription`, `isInaccessible`, `isSubtreeInaccessible`, `getRoles`, ARIA state helpers |
| Testing Library | `packages/testing-library` | `@testing-library/dom` implementation |

## Performance invariants

1. **No per-call allocation on hot reads** (attribute lookups, tree traversal, selector matching).
2. **Lazy wrapper state:** create `childNodes`, `classList`, `dataset`, `style`, `attributes`,
   `Attr` nodes, computed styles, and live collections only on first use.
3. **Zero overhead when unused:** mutation observers, ranges, custom elements, and stylesheets pay
   nothing until active in a document.
4. **Version-stamped caches:** invalidate via `Document[$version]` / `Document[$styleVersion]`,
   never by walking trees.
5. **Fast startup:** keep bundled `@ctrl/dom` import and `createWindow()` minimal (worker startup
   profiling is documented in `bench/README.md`).
6. **No `Proxy` on hot paths** (especially indexed collection access).

## Memory lifecycle

Verified by `tests/compat/test/leaks`:

- `window.close()` (called on environment teardown) makes the window, its documents, nodes,
  observers, ranges, child iframes, and custom element definitions collectable, and
  `uninstallGlobals()` restores host globals.
- Removing or adopting a subtree drops `Document[$derived]` caches (`nodes/derived.ts`: selector
  results, live collection snapshots, form control lists) so detached subtrees are collectable.

Intentionally retained:

- the active current window (`window/current.ts`) until closed or replaced;
- open-window state (custom element registry, storage, history);
- up to 8 empty detached `render()` containers per document (`packages/react/src/pure.ts`), held
  weakly by the document;
- active host timers until they fire, are cleared, or the window closes;
- bounded process-wide string/parser caches (compiled selectors, inline style blocks, normalized
  CSS values, media query lists, `pattern` regexps, tag/attribute names) and singleton interface
  objects;
- original host globals captured by `installGlobals`.

## Spec deviations

Intentional differences from browser specs and jsdom are documented in
[docs/deviations.md](deviations.md).
