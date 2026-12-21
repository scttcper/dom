# @ctrl/dom

Monorepo with three published packages under `packages/`: `@ctrl/dom` (`packages/dom`, combining
the DOM implementation with `/react`, `/testing-library`, `/user-event`, `/jest-dom`, `/aria`,
`/vitest-environment`, `/vitest`, and `/register`), `@ctrl/dom-jest-environment`
(`packages/jest-environment`), and `@ctrl/sentry-tests` (`packages/sentry-tests`). Read
`docs/ARCHITECTURE.md` before making structural changes.

## Priorities (in order)

1. **Speed and low memory vs. jsdom and happy-dom:** stable hidden classes, monomorphic hot paths
   over `NodeImpl`, zero per-call allocation on hot reads, lazy initialization, and version-stamped
   caches.
2. **Drop-in compatibility:** match upstream Testing Library exports, behavior, error messages, and
   `prettyDOM` output, and match jsdom where suites rely on it.
3. **Spec compliance for React component tests:** no script execution, no navigation, no network,
   and no layout by default (opt-in `layout: "lite"`). Document intentional differences in
   `docs/deviations.md`.

## Conventions

- TypeScript, ESM, Node 26+. Use erasable syntax only (no `enum`, parameter properties, or
  `namespace`). Use `.ts` extensions on relative imports and single quotes (`oxfmt`).
- Do not use `lib.dom` types. Shared WebIDL dictionaries live in `packages/dom/src/webidl.ts`.
- Use plain `for` loops over arrays and linked lists on hot paths instead of iterators or closures.
- Link the exact spec section URL (and step numbers where helpful) in comments on spec algorithms
  (e.g. `// https://dom.spec.whatwg.org/#concept-node-insert`).
- Any window global or interface member absent from jsdom 26 or 30 must be registered in
  `packages/dom/src/window/compat.ts` (`COMPAT`); `tests/compat/test/surface/` enforces it against
  jsdom and `pnpm docs:compat` regenerates the table in `docs/deviations.md`.
- Keep attribution comments on code ported from upstream MIT/Apache-2.0 projects (installed
  reference packages are in `node_modules`).
- Keep `pnpm typecheck` clean and avoid adding dependencies unless necessary.

## Tests

- Vitest. Tests live in `packages/<pkg>/test/**/*.test.ts(x)` (with sub-projects under
  `packages/dom/test/<subpkg>/`); run a single project with `pnpm test --project <name>`
  (`@ctrl/dom`, `@ctrl/dom/react`, `@ctrl/dom-jest-environment`, `@ctrl/sentry-tests`, etc.).
  Package `exports` point directly to `dist/`, and `pnpm test` / `pnpm typecheck` run a cached
  `turbo run build` automatically so tests run against the real build without rebuilding unchanged
  packages. Bare `pnpm vitest` skips that build and runs against whatever `dist/` holds.
- Spec test files start with a docblock naming the spec(s) and linking sections under test;
  `describe` blocks include the section title and URL, and test names state the step or behavior
  pinned (see `packages/dom/test/nodes/tree.test.ts`).
- When porting upstream tests (WPT, Testing Library, user-event, jest-dom, dom-accessibility-api,
  aria-query), link the upstream file, keep the original assertions, and note intentional
  differences inline.
- Prefer differential tests against jsdom (+ stock Testing Library) when an oracle exists.
- For debugging a single failing React/Testing Library test, rerun that file with
  `CTRL_DOM_DEBUG=aria` (never for whole-suite runs, since differential tests assert exact upstream
  messages).
- Run `pnpm docs:spec` whenever spec links are added or removed in `src/` or `test/`
  (`tests/compat/test/docs/spec-coverage.test.ts` fails if stale).

## Benchmarks

Compare only against jsdom and happy-dom (and stock Testing Library on them), never browsers. Use
fresh processes per sample, report medians and spread, and include memory (heap after GC and RSS)
alongside time. See `bench/README.md`.

## Commands

```bash
pnpm build                                  # tsdown per package, cached by Turborepo
pnpm test                                   # cached build + all Vitest projects
pnpm test:changed                           # cached build + Vitest tests affected by git diff
pnpm test --project @ctrl/dom               # cached build + one project (any Vitest args)
pnpm test:watch -- --project @ctrl/dom      # turbo watch: rebuild on change, restart Vitest
pnpm test:pack                              # publint --strict, attw, and tests/pack smoke suite
pnpm typecheck                              # cached build + tsrs across workspace
pnpm lint                                   # oxlint
pnpm knip                                   # unused files, exports, dependencies (knip.json)
pnpm fmt                                    # oxfmt (CI runs pnpm fmt:check)
pnpm bench                                  # cached build + benchmarks (bench/)
pnpm bench:compare --base ../base --head .  # regression check between two clean checkouts
pnpm bench:deopts                           # cached build + fail on code of ours that keeps deoptimizing
pnpm docs:compat                            # regenerate compat table in docs/deviations.md
pnpm docs:spec                              # regenerate docs/spec-coverage.md
node downstream/track.ts                    # downstream runs vs downstream/baseline.json
```
