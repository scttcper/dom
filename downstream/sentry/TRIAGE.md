# Sentry triage

Tests that pass on jsdom and fail on @ctrl/dom at the pinned commit (`manifest.json`), and why. The
recorded run is in [README.md](README.md). It predates the `@container` and Jest scheduler fixes, so it
still lists the breadcrumb, GCP re-verification, `textWidgetVisualization` and `activityDrawer` tests.

## Differences we keep

- **`innerText` exists** (1 test, both modes). jsdom has none. Sentry's `useAutosizeInput` sets
  `sizingDiv.innerText`, which fills an invisible measuring div here and does nothing on jsdom, so
  `arithmeticBuilder/token/index.spec.tsx` "shows the full argument in a tooltip when it is truncated"
  finds two `span.duration`. A browser would too.
  Repro: `html-elements-innertext-absent-on-jsdom.test.ts`.
- **Timers taken from a removed iframe** (1 test, both modes). A timer function from an iframe bound to
  the page global runs on the page (WebIDL, browsers). jsdom drops it once the iframe is removed. rrweb's
  delayed `scrollTo` therefore fires here, logs "not implemented", and jest-fail-on-console fails
  `replays/details.spec.tsx` "starts the next replay paused when switching to a cached replay".
  Repro: `window-timers-from-removed-iframe-bound-to-page.test.ts`.
- **`calc()` serialization** (2 tests, both modes). We serialize `calc(100% - 0px)` as
  `calc(100% + 0px)`, as jsdom 31 does. jsdom 30, which Sentry runs on, keeps it as written, and
  `overlay.spec.tsx` "positions a drawer with ... banner height 0" compares against that.
- **Controlled number inputs** (1 test, ctrl-dom-full). Typing `19.99` gives `99`: the value is `""` at
  `19.`, so the component resets to `0`. Upstream user-event writes `19` there. This is the
  `<input type="number">` entry in [deviations.md](../../docs/deviations.md), and it is worth
  reconsidering. `addGiftBudgetAction.spec.tsx` "selects a budget with the keyboard and submits its gift
  amount".

## Intermittent

- `modal.spec.tsx` "does not close modal when pressing escape to close a select dropdown" (ctrl-dom).
  CompactSelect focuses the option in a `requestAnimationFrame`, and the test presses Escape without
  waiting for it. Flaky on jsdom too.
- `automations/detail.spec.tsx` "displays connected projects and monitors" (both modes). With several
  timers due, the virtual clock runs one per turn, so a queued React render can land between TanStack
  Query's `setTimeout(0)` flushes. Node runs every due timer first. The HTML event loop allows either
  order.

## What Sentry's jsdom workarounds hide

`ctrl-dom-nohacks` removes upstream's `getComputedStyle = el => el.style`, its Floating UI mock and its
`IntersectionObserver` class. The extra failures fall into two groups. The rest of the `components` and
`views` presets pass.

- user-event refuses to click elements with `pointer-events: none`. Overlays have it until their enter
  animation or positioning finishes, as in a browser.
- `toHaveStyle()` assertions written against inline styles only.
