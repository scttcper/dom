# Base UI downstream triage

What still fails on the pinned commit (`manifest.json`), and what was fixed. Current counts are
in [README.md](README.md) (generated from `downstream/baseline.json`).

## Open

### Popover focus race when tabbing backward from the trigger (upstream timing, not a DOM bug)

`PopoverRoot.test.tsx`: "… focus management > with focusable elements between the trigger and the
popup > closes and moves focus before the trigger when tabbing backward from the focused trigger"
(contained, detached and multiple detached trigger variants). Intermittent in both ctrl-dom modes
(stock and our user-event alike). The multiple detached trigger variant also failed on jsdom 31.0.1
at Base UI `7e8f36d`.

Cause, traced with focus-call stacks: the popup's initial focus is scheduled through Base UI's
test `requestAnimationFrame` shim (`test/setupVitest.ts`), a 0 ms Node `setTimeout`, which Node
fires no earlier than about 1 ms later. `await render()` resolves through React's `act`, which uses
`setImmediate`. When rendering takes under 1 ms, the `setImmediate` wins, the test runs
`trigger.focus()` first, and the late initial focus then pulls focus into the popup, so shift+Tab
never reaches the element before the trigger. Slower renders can mask the race by giving the timer
time to fire inside `render()`.

Making @ctrl/dom deterministic here would mean making it slower, so it stays a known race. Upstream
fix: wait one timer tick (or for the popup's initial focus) before `trigger.focus()`.

### Select filter trigger loses focus before ArrowDown

At Base UI `7e8f36d`, the controlled `SelectFilterRoot.test.tsx` case "relays ArrowDown on the
open trigger to the input" failed in the second ctrl-dom round and passed in the other two.
The assertion immediately after `await act(async () => trigger.focus())` found focus on the
"Filter countries" input. The test had not sent ArrowDown yet. `SelectFilterPopup` requests
initial focus on that input, so check when that focus runs relative to `trigger.focus()`.

### Menu filter scoping test calls `console.error` (not triaged)

`MenuFilterRoot.scoping.test.tsx`: "… does not extend to a plain submenu inside the filterable
menu". Intermittent on ctrl-dom, never on jsdom. It fails through `vitest-fail-on-console`
("Expected test not to call console.error()"). The cause is not investigated yet and there is no
repro.

## Fixed

Each has a differential repro in `repros/`, kept as a regression guard.

| what | fixed in | repro |
| --- | --- | --- |
| HTML element interface objects (`HTMLIFrameElement` etc.) missing from window; react-dom's commit phase threw on `instanceof` | html-elements | `repros/html-elements-interface-objects.test.ts` |
| `Node` constants only static, not on `Node.prototype`; stock dom-accessibility-api computed every name as `""` | dom-core | `repros/dom-core-node-constants-on-prototype.test.ts` |
| `NodeFilter` not exposed on window | window | `repros/window-nodefilter-global.test.ts` |
| Assigned `scrollTop`/`scrollLeft` dropped without layout | css | `repros/css-scroll-offsets-without-layout.test.ts` |
| `checkVisibility()` true for `display:none` / `[hidden]` | css | `repros/css-checkvisibility-display-none.test.ts` |
| `img.complete` true for a never-fetched `src` | html-elements | `repros/html-elements-img-complete-without-fetch.test.ts` |
| user-event `yieldBetweenActions` skipped the post-action timeout | user-event | `repros/user-event-yield-heuristic-skips-timeout.test.ts` |
| `validationMessage` precedence: custom error must win | html-forms | `repros/html-forms-custom-validity-message-precedence.test.ts` |
| `window.visualViewport` exists where jsdom has none (tests assume jsdom) | window | `repros/window-visualviewport-jsdom-parity.test.ts` |
| `<iframe>` had no nested browsing context | html-elements, window | `repros/html-elements-iframe-browsing-context.test.ts` |
| `TouchEvent` rejected touch-like init objects | events | `repros/events-touchevent-plain-touch-init.test.ts` |
