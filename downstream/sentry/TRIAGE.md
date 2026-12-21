# Sentry downstream triage

Pinned getsentry/sentry `d75c8032` (`manifest.json`). Failing tests are the ones that pass on jsdom
and fail on @ctrl/dom in the `all` run recorded in `downstream/baseline.json`. Repros live in
`repros/` and run each scenario on jsdom and on @ctrl/dom:
`pnpm downstream:repros sentry/`.

## Open

| # | cluster | tests | mode | owner | status | repro |
| --: | --- | --: | --- | --- | --- | --- |
| 20 | `innerText` exists (jsdom has none). Sentry's `useAutosizeInput` sets `sizingDiv.innerText`, which fills an invisible measuring div on @ctrl/dom and does nothing on jsdom, so `arithmeticBuilder/token/index.spec.tsx` "shows the full argument in a tooltip when it is truncated" finds two `span.duration`. A browser would find two as well | 1 | ctrl-dom, ctrl-dom-full | html-elements | jsdom quirk we do not copy (`docs/deviations.md`, `innerText`) | `html-elements-innertext-absent-on-jsdom.test.ts` |
| 21 | A timer function taken from an iframe and bound to the page global runs on the page (WebIDL, browsers). jsdom runs it on the iframe's window and drops it once that iframe is removed, so rrweb's `setTimeout(() => iframe.contentWindow.scrollTo(...), 1)` never fires there. Ours fires, the jsdom-30 profile reports `scrollTo` as not implemented, and jest-fail-on-console fails `replays/details.spec.tsx` "starts the next replay paused when switching to a cached replay" | 1 | ctrl-dom, ctrl-dom-full | window | jsdom quirk we do not copy | `window-timers-from-removed-iframe-bound-to-page.test.ts` |
| 22 | `modal.spec.tsx` "does not close modal when pressing escape to close a select dropdown": CompactSelect moves focus into the option in a `requestAnimationFrame`, and the test presses Escape without waiting for it. Flaky on jsdom too (listed as flaky in the baseline); we lose more often because a frame requested within 1 ms of the previous one is pushed out 16 ms | 1 (intermittent) | ctrl-dom | upstream test | upstream race; upstream should wait for focus before pressing Escape | none |
| 15 | `automations/detail.spec.tsx` "displays connected projects and monitors": `findByText('my-project')` sees the Connected Projects cell and the monitor row in one commit (jsdom commits the projects table first). With several timers due, the virtual clock runs one per turn and continues through `setImmediate`, so a React render queued before them runs between TanStack Query's `setTimeout(0)` flushes; Node runs every due timer before the check phase. The HTML event loop allows either order | 1 (intermittent) | ctrl-dom, ctrl-dom-full | window (clock) | left as is: not DOM behavior. Passed in all three recorded rounds at this pin | none |
| 23 | `focus()` does nothing inside `display: none`, as in browsers and jsdom 31; the jsdom 30 Sentry runs on focuses anyway. The breadcrumb list is `display: none` until a `@container (min-width: 512px)` rule shows it, and neither jsdom nor we apply `@container` rules (`docs/deviations.md`). So the search box in a breadcrumb menu cannot be typed into (`settingsBreadcrumbSelector.spec.tsx`) and Tab from a field to a breadcrumb link leaves the field focused, so it never saves (`configureIntegration.spec.tsx` "GCP re-verification", 7 tests) | 8 | ctrl-dom, ctrl-dom-full | css / html (focus) | open: fails on jsdom 31 too; applying `@container` size queries against the viewport width would fix it | none |
| 24 | We serialize `calc(100% - 0px)` as `calc(100% + 0px)`, as jsdom 31 does; jsdom 30 keeps it as written, which `overlay.spec.tsx` "positions a drawer with ... banner height 0" compares against | 2 | ctrl-dom, ctrl-dom-full | css | jsdom 31 behavior we follow | none |
| 25 | `textWidgetVisualization.spec.tsx` "renders markdown code blocks" finds the `<code>` of the first render, which the async syntax highlighter then replaces. The replacement lands before `findByText` returns here (2.1 ms against 2.4 ms) and after it on jsdom (9.0 ms against 5.1 ms) | 1 | ctrl-dom, ctrl-dom-full | upstream test | upstream race; upstream should query again after highlighting | none |
| 26 | Typing `19.99` into a controlled `<input type="number">` gives `99`: the value is `""` at `19.`, so the component resets to `0`. Upstream user-event writes `String(Number("19."))` = `19` there. `addGiftBudgetAction.spec.tsx` "selects a budget with the keyboard and submits its gift amount" | 1 | ctrl-dom-full | user-event | deliberate difference (`docs/deviations.md`, `user-event` `<input type="number">`), worth reconsidering | none |
| 27 | `activityDrawer.spec.tsx` "creates, edits, and deletes a comment by reference in the cached activity": a sonner toast's layout effect sets state outside `act()`, and jest-fail-on-console fails the test on React's warning. Not caused by the idle-skipping clock (fails with `CTRL_DOM_TIME_SKIP=0`) | 1 | ctrl-dom, ctrl-dom-full | ? | needs a closer look | none |

## Fixed

| # | what | where fixed | repro |
| --: | --- | --- | --- |
| 28 | `new Error("x") instanceof RequestError` was true for any `class RequestError extends Error`: subclasses inherited the `Symbol.hasInstance` that lets the test realm's error constructors accept our DOM's errors, and it always checked the base constructor. 14 tests, mostly retry logic: `queryClientConfig`, `invoiceDetails`, `billingInformation`, `getRequestErrorUserMessage`, `groupList`, `groupReplays` and others | jest-environment, vitest-environment | `packages/jest-environment/test/environment.test.ts` |
| 16 | The jsdom-30 profile forwards "Not implemented: navigation" as `console.error(error.stack, error.detail)`, jsdom 26's shape; jest-environment-jsdom on jsdom 27+ logs `error.message`, then the error. `tabs.spec.tsx` "preserves selection when an overflowing link is opened with a modifier" checks that every argument contains the message | jest-environment | `jest-environment-not-implemented-forwarded-args.test.ts` |
| 17 | A 0 ms wait in `asyncWrapper`'s drain can end after a timer set after the wait began, so TanStack Query's notify timer renders first. `issuesQuery.spec.tsx` "renders matching issues in a collapsible block" then finds two matches and times out. Needs over 1 ms of real work before the drain, so it passes on a cold run and fails warm | window (clock), called from react | `window-clock-zero-delay-wait-overtaken-by-later-timer.test.ts` |
| 18 | user-event's wait between actions keeps yielding while immediates are queued, so a whole React render, commit and effect chain runs before the next action, where stock user-event's 0 ms timer lets about one task through. `settingsNavigationTour.spec.tsx` "leaves focus in a field the user is typing in when the tour starts", `tempest/index.spec.tsx` "clears the guided step and setup instructions when switching tabs" | user-event | `user-event-yield-runs-queued-immediates-before-action.test.ts` |
| 19 | jest-dom's element check reads the document's internal window and throws "received value must be an HTMLElement or an SVGElement" for an element of a `createHTMLDocument()` document, before looking at an overridden `ownerDocument.defaultView` as upstream does. `pictureInPicture.spec.tsx`, both tests | jest-dom | `jest-dom-element-check-honors-overridden-defaultview.test.ts` |
| 1 | Interface isolation deleted lazily installed collection index getters (`el.children[0]` undefined after a worker's first file) | jest-environment + dom-core | `jest-environment-isolation-drops-index-getters.test.ts` |
| 2 | `navigator.clipboard` was getter-only, so `Object.assign(navigator, {clipboard})` threw | window | `window-navigator-clipboard-assignable.test.ts` |
| 3 | @ctrl/dom's Testing Library ignored a user-replaced `window.getComputedStyle` | testing-library | `testing-library-honors-replaced-getcomputedstyle.test.ts` |
| 4 | `Node.prototype` had no `nodeName` accessor, breaking DOMPurify | dom-core | `dom-core-node-nodename-accessor-on-node-prototype.test.ts` |
| 5 | `navigator.platform` followed the host OS; it is now `""` as on jsdom | window | `window-navigator-platform-host-os.test.ts` |
| 6 | Window methods bound to the host global (rrweb) threw | window (`docs/deviations.md`) | `window-methods-called-on-host-global.test.ts` |
| 7 | Native `fetch`/`Request`/`Response` on the window changed jest-fetch-mock's path | window | `window-fetch-primitives-exposed.test.ts` |
| 8 | `Element.getAnimations` made React Aria's `useDisclosure` take its animated path | html-elements | `html-elements-getanimations-feature-probe.test.ts` |
| 9 | Tests assert jsdom's "Not implemented: navigation" console.error | `aeb8f19` (jsdom profiles report jsdom's "Not implemented" errors) | `html-elements-link-navigation-jsdom-diagnostic.test.ts` |
| 10 | `element.style` kept author color text instead of the serialized value | css | `css-inline-color-serialization.test.ts` |
| 11, 12 | `conversationsQuery` embed LoadingError; `userDropdown` "shows admin link" | no longer fail; cause not identified | none |
| 13 | framer-motion frame lost at `jest.useRealTimers()` (`passwordReset`) | `2fd9852` | `packages/jest-environment/test/environment.test.ts` |
| 14 | act() warning from user-event's `wait()` under fake timers (`passwordReset`) | `4250ee6` | `packages/user-event/test/react/fake-timers-settle.test.tsx` |
| | Window timers kept finished test files' contexts alive after `window.close()` | window + jest-environment | `window-timers-survive-close-leak.test.ts` |
| | Workers crashed after teardown (`window is not defined`) | `cf0a3f9` | none |
| | Performance: the environment now runs tests on a `vm.constants.DONT_CONTEXTIFY` context, as jsdom 30 does | `0fb647f` | none |

## ctrl-dom-nohacks (experiment): what Sentry's jsdom hacks hide

Measured at the older pin `503ad2e4` with the `components` and `views` presets. With upstream's
`getComputedStyle = el => el.style`, Floating UI mock and `IntersectionObserver` class removed on
top of ctrl-dom-full, the extra failures fall into two groups:

| signature | why |
| --- | --- |
| user-event "Unable to perform pointer interaction as the element has `pointer-events: none`" | real cascade: overlays and menus are `pointer-events: none` until their (framer-motion) enter animation or positioning completes; with Sentry's hack user-event never sees author CSS. Test-side assumption, same in a browser |
| `toHaveStyle()` | assertions written against inline-style-only `getComputedStyle` |

Every other test passes with our real implementations: Floating UI runs unmocked and
`IntersectionObserver` needs no stub. `getComputedStyle = el => el.style` is still needed for test
compatibility (not speed) by the tests above.
