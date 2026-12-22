# Base UI triage

What still fails at the pinned commit (`manifest.json`), and why. Current counts are in
[README.md](README.md). All three are intermittent.

## Popover focus race when tabbing backward from the trigger

`PopoverRoot.test.tsx`: "closes and moves focus before the trigger when tabbing backward from the
focused trigger" (contained, detached and multiple detached triggers). It also fails in some jsdom rounds.

The popup's initial focus is scheduled through Base UI's test `requestAnimationFrame` shim, a 0 ms Node
`setTimeout` that fires after about 1 ms. `await render()` resolves through `setImmediate`. When rendering
takes under 1 ms, the test calls `trigger.focus()` first, and the late initial focus then pulls focus into
the popup. Slower renders hide the race. The fix belongs upstream: wait for the popup's initial focus
before focusing the trigger.

These cases are on the baseline's `flaky` list, which `compareFailures` ignores, so check the individual
rounds when updating the pin.

## Select filter trigger loses focus before ArrowDown

`SelectFilterRoot.test.tsx`: "relays ArrowDown on the open trigger to the input" (controlled and
uncontrolled `open`). `expect(trigger).toHaveFocus()` fails right after `trigger.focus()`, because the
"Filter countries" input has focus. `SelectFilterPopup` requests initial focus on that input, so this is
probably the same kind of race. Not confirmed.

## Menu filter scoping test calls `console.error`

`MenuFilterRoot.scoping.test.tsx`: "does not extend to a plain submenu inside the filterable menu", on
ctrl-dom only. It fails through `vitest-fail-on-console`. Cause unknown, no repro yet.
