# React Aria triage

What still fails at the pinned commit (`manifest.json`), and why. Current counts are in
[README.md](README.md).

## `useOverlayPosition` "at top"

1 test, both modes: "should position the overlay relative to the trigger at top". It passes only on
jsdom 26.

The test expects `bottom` to be measured from a 600 px container. React Aria's `getContainingBlock` walks
up to the first ancestor whose computed `transform` is not `none`. jsdom 26 returns `""` for unset
properties, so the walk stops at the container by accident. jsdom 30 and @ctrl/dom compute `none`, so it
reaches the viewport. We keep the spec value.

## user-event version

7 tests, ctrl-dom-full only. react-spectrum pins `@testing-library/user-event` 14.6.5, and
`@ctrl/dom/user-event` tracks 14.6.8. Stock 14.6.8 fails the same tests, so we keep its behavior.

- **Double `onPress`** (6 tests): Checkbox, Radio and Switch "should support press state with keyboard".
  [testing-library/user-event#1325](https://github.com/testing-library/user-event/pull/1325) changed the
  `pointerType` of the `click` after a Space keyup from `"undefined"` to `""`. React Aria's `usePress` treats
  that as a virtual click and presses again. Pinned by
  `packages/dom/test/user-event/react/press.test.tsx`.
- **`act()` warning** (1 test): Autocomplete "should properly filter and autofocus the first item when typing
  forward". On blur, 14.6.8 dispatches `change` through a synchronous `act()` inside the outer async one,
  which clears React's queue, so later updates warn. Pinned by
  `packages/dom/test/user-event/react/blur-change-act.test.tsx`.
