# Changelog

## [0.5.10](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.9...@ctrl/dom@0.5.10) (2026-12-25)


### Bug Fixes

* **css:** Respect cascade layers inside appended containers ([#105](https://github.com/scttcper/dom/issues/105)) ([94c6e4a](https://github.com/scttcper/dom/commit/94c6e4a3bce8dbcd61665bb75b1069a17099e799))
* **vitest:** Use our jest-dom when setupFiles names the stock one ([#104](https://github.com/scttcper/dom/issues/104)) ([9da592a](https://github.com/scttcper/dom/commit/9da592a155cab8c8f92e59546ac937e9c17b4005))


### Performance

* **css:** Answer more visibility checks without a full cascade ([#107](https://github.com/scttcper/dom/issues/107)) ([4ff5927](https://github.com/scttcper/dom/commit/4ff5927727b8adb995ad8817228be90f7313b883))
* **css:** Don't let all: unset turn off the visibility shortcuts ([#108](https://github.com/scttcper/dom/issues/108)) ([41d146d](https://github.com/scttcper/dom/commit/41d146db6649dd4f91c8b363426d2b8501259cc2))
* **css:** Keep the visibility fast path for rules with comments ([#103](https://github.com/scttcper/dom/issues/103)) ([323cdc9](https://github.com/scttcper/dom/commit/323cdc9fe0a62e411a5e0ab52573ab7862834b0d))
* **css:** Parse style element text when something reads it ([#91](https://github.com/scttcper/dom/issues/91)) ([b400a51](https://github.com/scttcper/dom/commit/b400a51727a979a70fcf375822ef3ca7ec25c394))
* **css:** Place style tags inserted before others cheaply ([#102](https://github.com/scttcper/dom/issues/102)) ([2ee4663](https://github.com/scttcper/dom/commit/2ee466353a89f7acbd72158344f6c76a29727706))
* **css:** Share one rule index between roots with the same sheets ([#94](https://github.com/scttcper/dom/issues/94)) ([70b0259](https://github.com/scttcper/dom/commit/70b0259e19eeda5194d500d060863e67dee2cc01))
* **css:** Stop nested flex layout from doubling at every level ([#96](https://github.com/scttcper/dom/issues/96)) ([d5775f0](https://github.com/scttcper/dom/commit/d5775f07240b6f1b38db957f47ef3f541d51c3d5))
* **css:** Stop retrying ancestors a selector already ruled out ([#100](https://github.com/scttcper/dom/issues/100)) ([6a98180](https://github.com/scttcper/dom/commit/6a9818030f9c31405ef8fd371ba3e25d3f487d69))
* **dom:** Resolve duplicate-id labels once ([#92](https://github.com/scttcper/dom/issues/92)) ([c6770fd](https://github.com/scttcper/dom/commit/c6770fd7cf3c8441791a398a158ec8fb189eb12b))
* **dom:** Stop rebuilding form control lists ([#101](https://github.com/scttcper/dom/issues/101)) ([34dc867](https://github.com/scttcper/dom/commit/34dc867f82c18be8c9cee6de1af87e2931dcdb9b))
* **dom:** Stop rescanning shadow hosts on every insert ([#95](https://github.com/scttcper/dom/issues/95)) ([3b548e6](https://github.com/scttcper/dom/commit/3b548e6c1adea75d2f2fefe8960f879ddc1a76b2))
* **forms:** Make validity reads on radio groups cheaper ([#106](https://github.com/scttcper/dom/issues/106)) ([4cebbd2](https://github.com/scttcper/dom/commit/4cebbd25f3a8910c812048b1c593adc216728802))
* **testing-library:** Stop prettyDOM at the print limit ([#97](https://github.com/scttcper/dom/issues/97)) ([eb89b09](https://github.com/scttcper/dom/commit/eb89b094432b75cdcef182078354a22a77c4bce7))
* **user-event:** Stop leaking a live range per delete ([#98](https://github.com/scttcper/dom/issues/98)) ([6041d33](https://github.com/scttcper/dom/commit/6041d336014e21f8b71357ccd42d731f2235dd1f))

## [0.5.9](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.8...@ctrl/dom@0.5.9) (2026-12-22)


### Bug Fixes

* **css:** Apply [@container](https://github.com/container) size queries against the viewport ([#88](https://github.com/scttcper/dom/issues/88)) ([80baa21](https://github.com/scttcper/dom/commit/80baa21ceb72b16b63ca99d129e2ab5db58e0886))
* **css:** Stop dropping function rules with a quoted parenthesis ([#82](https://github.com/scttcper/dom/issues/82)) ([a232885](https://github.com/scttcper/dom/commit/a23288525572bfcad008e1f3eff03895705ead50))
* **jest-environment:** Leave out setImmediate and MessageChannel ([#89](https://github.com/scttcper/dom/issues/89)) ([8c0bda6](https://github.com/scttcper/dom/commit/8c0bda6227d38d2f7df8d70a8d34ef94a715038d))
* **jest-environment:** Stop unrelated errors matching Error subclasses ([#87](https://github.com/scttcper/dom/issues/87)) ([7dbec9f](https://github.com/scttcper/dom/commit/7dbec9f1b8dc5fd9a04c881d7adb0d69f30a9e54))
* **selectors:** Stop :current() from matching like :is() ([#83](https://github.com/scttcper/dom/issues/83)) ([61ba654](https://github.com/scttcper/dom/commit/61ba6541454b66552dab4de2d87f23748f9c1fd6))


### Performance

* **dom:** Slim down the bundle and ship user-event once ([#85](https://github.com/scttcper/dom/issues/85)) ([6d90a4d](https://github.com/scttcper/dom/commit/6d90a4dbde6d241fc25e579b355d1909079732ec))
* **dom:** Speed up classList, live children and Tab past radios ([#90](https://github.com/scttcper/dom/issues/90)) ([a8cd0f3](https://github.com/scttcper/dom/commit/a8cd0f3b7a86c5bed25f114b3d1ce4500b53e81d))

## [0.5.8](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.7...@ctrl/dom@0.5.8) (2026-12-18)


### Bug Fixes

* **vitest:** Load React from a warm module cache ([9d9fcb9](https://github.com/scttcper/dom/commit/9d9fcb93aa53398bc4344a19c2a00981e473e251))


### Performance

* **css:** Skip unnecessary style resolution and serialization ([8911dd4](https://github.com/scttcper/dom/commit/8911dd4ed6ea0ffbb68850ffe2d2fd255019e4ea))
* **dom:** Avoid repeated tree walks and class parsing ([703897c](https://github.com/scttcper/dom/commit/703897cfeba4407d65d6c88aa393a99b67d9dc04))
* **dom:** Cut test setup and timer overhead ([68762a2](https://github.com/scttcper/dom/commit/68762a2c7a313f172275af7ded2d8c0961aeda74))
* **dom:** Evaluate simple descendant :has() queries in linear time ([c226b1c](https://github.com/scttcper/dom/commit/c226b1cccc54272910b9218a95b3cc6dd40c25d6))
* **dom:** Index shuffled collection position reads ([1c53eb2](https://github.com/scttcper/dom/commit/1c53eb20ba45ff182c18d4ea4ecc76195d904660))
* **dom:** Index wide nth-of-type queries ([6c98109](https://github.com/scttcper/dom/commit/6c98109d5fd3e1e7c64c09d9c09efaabcb74add1))

## [0.5.7](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.6...@ctrl/dom@0.5.7) (2026-12-16)


### Bug Fixes

* **dom:** Keep indices live and speed up form and text queries ([6a7eddd](https://github.com/scttcper/dom/commit/6a7edddf793c01a709066248d374dddff19b1011))


### Performance

* **dom:** Batch named shadow slot reassignment ([#67](https://github.com/scttcper/dom/issues/67)) ([654e1d1](https://github.com/scttcper/dom/commit/654e1d15132944ba09d5ee6120c6502e43ff54b7))
* **dom:** Keep the base URL cached across unrelated edits ([162d575](https://github.com/scttcper/dom/commit/162d5750e730198d6427d5136844d5a94c5de25f))
* **dom:** Speed up role queries for buttons with decorative icons ([fe7fd8f](https://github.com/scttcper/dom/commit/fe7fd8f5a5d9553068a1d9104265d1422ace00dc))
* **dom:** Speed up style checks and React key warnings ([#68](https://github.com/scttcper/dom/issues/68)) ([169f652](https://github.com/scttcper/dom/commit/169f652fd269dc6ea2f40b943f71f7e4790b35ea))
* **testing-library:** Index repeated exact queries ([a1e1adc](https://github.com/scttcper/dom/commit/a1e1adcd37e46f5cb428c2aaa86e79f41b460e66))

## [0.5.6](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.5...@ctrl/dom@0.5.6) (2026-12-16)


### Bug Fixes

* **dom:** Keep children indices live before length is read ([c6c6c74](https://github.com/scttcper/dom/commit/c6c6c7439fe0d4efc67f626008efdd3a7fe2029a))


### Performance

* **dom:** Avoid shifting large live children collections ([4471710](https://github.com/scttcper/dom/commit/4471710cde4db305518d053259cc302003527015))
* **dom:** Speed up NodeList creation for common queries ([209617e](https://github.com/scttcper/dom/commit/209617e92fc770b093cccb67641a32f64a365d81))

## [0.5.5](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.4...@ctrl/dom@0.5.5) (2026-12-16)


### Performance

* **dom:** Reuse parser and query buffers ([2fd5395](https://github.com/scttcper/dom/commit/2fd53957d71b000cdfa0acacbfb1f3f64be604e9))
* **dom:** Speed up Bun collections and benchmark Carbon Svelte ([#57](https://github.com/scttcper/dom/issues/57)) ([44f6695](https://github.com/scttcper/dom/commit/44f6695cfeda7e8c9fc69e0873d753f3cef5f64f))

## [0.5.4](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.3...@ctrl/dom@0.5.4) (2026-12-14)


### Bug Fixes

* **dom:** Align iframe, cookie and XML behavior with jsdom 31.3 ([#55](https://github.com/scttcper/dom/issues/55)) ([8e4c813](https://github.com/scttcper/dom/commit/8e4c813c6ba828ec5736955ab85f5a017f503175))

## [0.5.3](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.2...@ctrl/dom@0.5.3) (2026-12-13)


### Performance

* **dom:** Speed up window setup and stabilize shadow host lookups ([#53](https://github.com/scttcper/dom/issues/53)) ([aa29634](https://github.com/scttcper/dom/commit/aa29634029e76ef84ee4d5a1d17bb8685e0cafa7))

## [0.5.2](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.1...@ctrl/dom@0.5.2) (2026-12-12)


### Performance

* **dom:** Reduce allocations and repeated tree scans in React tests ([#50](https://github.com/scttcper/dom/issues/50)) ([148c937](https://github.com/scttcper/dom/commit/148c937a7340d9155640112a57484be018007819))
* **dom:** Shrink bundles and reduce allocations in React tests ([#52](https://github.com/scttcper/dom/issues/52)) ([6fc82aa](https://github.com/scttcper/dom/commit/6fc82aa5f253a14b0b7021fc16d9ca048e34ca61))

## [0.5.1](https://github.com/scttcper/dom/compare/@ctrl/dom@0.5.0...@ctrl/dom@0.5.1) (2026-12-11)


### Performance

* **vitest:** Unproxy React CJS packages and skip cjs-module-lexer ([#47](https://github.com/scttcper/dom/issues/47)) ([4bb0bc2](https://github.com/scttcper/dom/commit/4bb0bc21ecb99a21b84a64a595f685084a00f697))

## [0.5.0](https://github.com/scttcper/dom/compare/@ctrl/dom@0.4.12...@ctrl/dom@0.5.0) (2026-12-11)


### Features

* **dom:** Track jsdom 31.2 with one moving jsdom profile ([#45](https://github.com/scttcper/dom/issues/45)) ([cd285bb](https://github.com/scttcper/dom/commit/cd285bb534cb27a377ccf3e7d014905874bbafd0))

## [0.4.12](https://github.com/scttcper/dom/compare/@ctrl/dom@0.4.11...@ctrl/dom@0.4.12) (2026-12-09)


### Bug Fixes

* **dom:** Retain ownObjectCreateMaps objects against minifier DCE ([aa9a13f](https://github.com/scttcper/dom/commit/aa9a13fe997fe469a030e0afa6bdb006ae7f186d))
* **user-event:** Sync the port with upstream 14.6.14 ([d63526b](https://github.com/scttcper/dom/commit/d63526b6dec1307a469704b75f19d8b8021f0382))


### Performance

* **dom:** Trim per-file startup costs found in downstream profiles ([#44](https://github.com/scttcper/dom/issues/44)) ([6bc9a3e](https://github.com/scttcper/dom/commit/6bc9a3e7a3151b906cfc6ade9fb5ea31ec40457d))
