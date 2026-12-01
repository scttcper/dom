# React Aria downstream triage

Pinned `adobe/react-spectrum@4143745` (2026-11-30), Jest 30.4.2, React 19.3.0, upstream baseline
`jest-environment-jsdom` 30.4.1 / jsdom 26.1.0. Current counts: the generated table in
[README.md](README.md).

## Open

| mode | tests | cause | status |
| --- | --: | --- | --- |
| both | 1 | `useOverlayPosition` "should position the overlay relative to the trigger at top" | parked: passes only on jsdom 26 (see below) |
| ctrl-dom-full | 6 | Checkbox/Radio/Switch (and their Field variants) "should support press state with keyboard": `onPress` called twice | user-event version pin, not ours (see below) |
| ctrl-dom-full | 1 | Autocomplete "async filtering performed outside the autocomplete ... typing forward": `act()` warning | user-event version pin, not ours (see below) |

### `useOverlayPosition` "at top"

The test expects the overlay's `bottom` to be measured from a 600 px container. React Aria's
`getContainingBlock` uses `offsetParent`, else walks up to the first ancestor whose computed
`transform` (or `filter`, `contain`, `willChange`) makes it a containing block, else the viewport.
In this test `offsetParent` is null on every engine. jsdom 26 returns `""` for unset computed
properties, and React Aria counts `transform !== 'none'` as a containing block, so the walk stops
at the container by accident. jsdom 30 and @ctrl/dom compute `none`, so the walk reaches the
viewport. We keep the spec value.

### user-event version pin (ctrl-dom-full only)

react-spectrum pins `@testing-library/user-event` 14.6.5; `@ctrl/dom/user-event` tracks 14.6.8.
Stock 14.6.8 fails the same tests.

- Double `onPress`: upstream commit 71a5475 (testing-library/user-event#1325) changed the `click`
  dispatched by a Space keyup from `pointerType: "undefined"` to `""`. React Aria's `usePress`
  treats `detail === 0 && !pointerType` as a virtual click and presses again. Pinned by
  `packages/user-event/test/react/press.test.tsx`, which runs ours and stock 14.6.8 side by side.
- Autocomplete `act()` warning: on blur, user-event's `prepareDocument` dispatches `change`. In
  14.6.8 that goes through RTL's `eventWrapper`, a synchronous `act()` that runs inside the outer
  async `act()`'s queue flush and clears React's `actQueue`, so later updates in that flush warn.
  The CommonJS build of 14.6.5 that Jest loads dispatches the event without `act()`. Pinned by
  `packages/user-event/test/react/blur-change-act.test.tsx`, which shows stock 14.6.8 + stock RTL
  emitting the same warning.

We keep 14.6.8's behavior.

## Fixed

Repros run with `pnpm vitest run --config downstream/vitest.config.ts react-aria`. Each runs the
same scenario on jsdom (or stock user-event) and on @ctrl/dom.

| what | area | fixed in | repro |
| --- | --- | --- | --- |
| `CSS` namespace frozen, so `CSS.supports = ...` threw (Sheet.test.js failed to load) | css | 7c74ddf | `repros/css-namespace-frozen.test.ts` |
| `PointerEvent` exposed while the suite assumes jsdom 26; now absent under the default `compat` profile | jest-environment | 3633af5 | `repros/window-pointerevent-exposed.test.ts` |
| `offsetParent` always null, so overlays resolved to the viewport | css | 7c74ddf | `repros/css-offsetparent-positioned-ancestor.test.ts` |
| rAF frame task wedged by a dropped fake timer; `jest.useFakeTimers()` did not fake rAF | window, jest-environment | cf0a3f9 | `repros/window-raf-frame-task-lost-with-fake-timers.test.ts` |
| Interface prototype patches leaked across test files of a worker | jest-environment | cf0a3f9 | `repros/jest-environment-prototype-state-shared-across-files.test.ts` |
| Non-configurable `ShadowRoot.prototype.outerHTML` from shadow-dom-testing-library survived per-file isolation | jest-environment | 1b93804 | |
| Wrapper internals were enumerable own properties (masked failures, Jest `--json` crash) | dom-core | 513052f, f5b3a69 | `repros/dom-core-wrapper-internals-enumerable.test.ts` |
| `validationMessage` text differed from jsdom's "Constraints not satisfied" | html-forms | 5a8c966 | `repros/html-forms-validation-message-text.test.ts` |
| Teardown deleted `window`, so late React work killed the worker | jest-environment | cf0a3f9 | `repros/jest-environment-teardown-removes-window.test.ts` |
| iframe child window shares the parent's interface objects (still a deviation in `docs/deviations.md`; the affected tests pass) | window | 87efa87, 8c7dfa5 | `repros/window-iframe-shares-interface-objects.test.ts` |
| `inert` IDL attribute exposed, so drag tests saw rows behind the drag | html | f5b3a69 | |
| `AbortSignal.timeout` ignored fake timers | window | 12fda74 | |
| `screen.orientation` with a fixed angle hid rotation; removed like jsdom | window | 12fda74 | |
| Focus into an iframe fired focus at the `<iframe>` | html | 87efa87 | |
| Events at the window reported the Window instance, not the global, as `target` | events | 8c7dfa5 | |
| Computed `background` in long form | css | d8fd2a1 | |
| `InputEvent.getTargetRanges` / `hidden` returning "until-found" | events, html | 99e97df | |
| Canceled `invalid` events let a required form submit | html-forms | 1750669 | |
| `window.matchMedia` present, so mock-match-media never installed | jest-environment | fe768ef | |
| user-event's fallback `PointerEvent` lost `pointerType`/`width`/`pressure` | user-event | c8832bb | `packages/user-event/test/event/fallback-constructors.test.ts` |
| `--shims user-event` alone lost `act()` wrapping | user-event | 83eab21 | |
