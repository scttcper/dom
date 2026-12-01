# Radix Primitives downstream triage

Suite: `radix-ui/primitives` at the commit pinned in `manifest.json`, `unit` project,
`--preset all`. Current counts are in [README.md](README.md) (from `downstream/baseline.json`).

## Open

None. Every test that passes on jsdom passes in both ctrl-dom modes.

## Fixed

| what | where fixed | repro |
| --- | --- | --- |
| `for…in` over `ValidityState` yielded an internal field instead of its WebIDL attributes, so Radix Form's `validityStateToObject` / `hasBuiltInError` broke (4 `form.test.tsx` tests) | `packages/dom/src/html/forms/validation.ts` (element reference stored non-enumerable) | `repros/html-forms-validitystate-for-in.test.ts` |
| `HTMLElement.prototype.inert` exists where jsdom has none, so `supportsInert()` and the jsdom-recorded `suppressOthers` snapshot failed (2 `aria-hidden.test.tsx` tests) | `packages/dom/src/window/compat.ts`: `inert` is exposed only in the `modern` profile; the default `jsdom-30` profile hides it | `repros/html-elements-inert-jsdom-parity.test.ts` |
