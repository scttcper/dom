# Comparison results

Measured 2026-11-30 on Apple M4 Max, 14 cores, 36 GB, darwin arm64, Node 26.14.0 by `pnpm compare` (comparison/report.ts). How each number is measured: [README.md](README.md).

## `vitest run`, 100 React test files

3 runs per contender, 4 workers, Vitest's default pool (a fresh worker per file): median [min–max] over runs, speedup vs jsdom in parentheses.

|  | jsdom 31.0.1 | happy-dom 21.0.4 | ctrl-dom 9e6ef41 | ctrl-dom + its Testing Library 9e6ef41 |
| --- | ---: | ---: | ---: | ---: |
| Wall time | 11.57 s [11.52 s–11.61 s] | 8.39 s (1.4×) [8.33 s–8.55 s] | 6.27 s (1.8×) [6.16 s–6.38 s] | **2.23 s** (5.2×) [2.21 s–2.37 s] |
| Environment setup per file (Vitest's mean) | 235 ms [235 ms–236 ms] | 125 ms (1.9×) [124 ms–127 ms] | 33.5 ms (7.0×) [33.2 ms–33.8 ms] | **5.92 ms** (40×) [5.64 ms–6.16 ms] |
| Worker RSS after a file (median) | 169 MB [169 MB–169 MB] | 129 MB [129 MB–129 MB] | 127 MB [127 MB–127 MB] | **110 MB** [110 MB–110 MB] |

## `vitest run --pool vmForks`, 100 React test files

The same files in Vitest's VM pool: 4 long-lived workers, a fresh vm context and environment per file. 3 runs per contender, median [min–max], speedup vs jsdom in parentheses.

|  | jsdom 31.0.1 | happy-dom 21.0.4 | ctrl-dom 9e6ef41 | ctrl-dom + its Testing Library 9e6ef41 |
| --- | ---: | ---: | ---: | ---: |
| Wall time | 1.87 s [1.85 s–1.88 s] | 1.78 s (1.1×) [1.77 s–1.79 s] | 1.36 s (1.4×) [1.34 s–1.36 s] | **1.22 s** (1.5×) [1.21 s–1.23 s] |
| Environment setup per file (Vitest's mean) | 12.7 ms [12.7 ms–13.6 ms] | 6.20 ms (2.0×) [6.19 ms–6.23 ms] | 1.70 ms (7.5×) [1.70 ms–1.71 ms] | **1.35 ms** (9.4×) [1.34 ms–1.89 ms] |
| Worker RSS after a file (median) | 298 MB [287 MB–311 MB] | 264 MB [262 MB–264 MB] | 252 MB [251 MB–254 MB] | **235 MB** [234 MB–246 MB] |

## `jest`, 100 React test files

The same tests as plain CommonJS (no transform), each DOM's Jest environment, 4 workers, after one untimed run (warm haste map). 3 runs per contender, median [min–max], speedup vs jest-environment-jsdom in parentheses.

|  | jest-environment-jsdom 30.5.2 (jsdom 26.1.0) | @happy-dom/jest-environment 21.0.4 | @ctrl/dom-jest-environment 9e6ef41 | @ctrl/dom-jest-environment + its Testing Library 9e6ef41 |
| --- | ---: | ---: | ---: | ---: |
| Wall time | 2.36 s [2.35 s–2.40 s] | 2.26 s (1.0×) [2.17 s–2.29 s] | 1.83 s (1.3×) [1.79 s–1.83 s] | **727 ms** (3.2×) [714 ms–729 ms] |
| Environment load per file (Jest's perfStats) | 9.98 ms [9.88 ms–10.3 ms] | 6.64 ms (1.5×) [6.54 ms–6.99 ms] | **2.59 ms** (3.9×) [2.57 ms–2.74 ms] | **2.59 ms** (3.9×) [2.55 ms–2.62 ms] |
| Worker RSS after a file (median) | 297 MB [288 MB–300 MB] | 276 MB [272 MB–282 MB] | 240 MB [234 MB–243 MB] | **196 MB** [192 MB–196 MB] |

## Cold start

A fresh process per sample (10 each, interleaved): the environment's `setup()` (importing the DOM included), then the first test (import React and Testing Library, render, `getByRole`). Median [min–max].

|  | jsdom 31.0.1 | happy-dom 21.0.4 | ctrl-dom 9e6ef41 | ctrl-dom + its Testing Library 9e6ef41 |
| --- | ---: | ---: | ---: | ---: |
| Environment setup | 227 ms [220 ms–349 ms] | 122 ms (1.9×) [115 ms–174 ms] | 43.3 ms (5.3×) [43.2 ms–43.6 ms] | **34.4 ms** (6.6×) [34.1 ms–46.6 ms] |
| First test | 65.3 ms [56.1 ms–69.0 ms] | 53.4 ms (1.2×) [44.8 ms–56.1 ms] | 59.6 ms (1.1×) [57.2 ms–61.6 ms] | **20.0 ms** (3.3×) [19.1 ms–28.8 ms] |
| Total | 288 ms [284 ms–418 ms] | 177 ms (1.6×) [160 ms–224 ms] | 103 ms (2.8×) [100 ms–105 ms] | **54.7 ms** (5.3×) [53.9 ms–75.3 ms] |
| Heap after GC | 41 MB [41 MB–41 MB] | 25 MB [25 MB–25 MB] | 21 MB [21 MB–21 MB] | **16 MB** [16 MB–19 MB] |
| RSS | 168 MB [167 MB–180 MB] | 135 MB [133 MB–136 MB] | 126 MB [125 MB–129 MB] | **101 MB** [101 MB–121 MB] |

## Benchmarks: dom.bench.ts

Median time per iteration (Vitest bench, warm; ± relative margin of error at 95%), speedup vs jsdom in parentheses.

|  | jsdom 31.0.1 | happy-dom 21.0.4 | ctrl-dom 9e6ef41 |
| --- | ---: | ---: | ---: |
| Parse a 220 KB page (body.innerHTML =) | 32.9 ms ±1.2% | 31.6 ms (1.0×) ±1.1% | **1.43 ms** (23×) ±1.5% |
| Serialize the page (body.innerHTML) | 1.09 ms ±1.0% | 1.57 ms (0.7×) ±0.6% | **534 µs** (2.0×) ±1.1% |
| Array.from(querySelectorAll('li')) | 104 µs ±0.3% | **5.96 µs** (18×) ±0.2% | 8.67 µs (12×) ±0.1% |
| Array.from(querySelectorAll('.card')) | 36.6 µs ±0.2% | **1.92 µs** (19×) ±0.1% | 2.71 µs (14×) ±0.1% |
| Array.from(querySelectorAll('[aria-label]')) | 807 µs ±0.6% | **4.33 µs** (186×) ±0.2% | 6.17 µs (131×) ±0.1% |
| Array.from(querySelectorAll('[class~="card"]')) | 1.32 ms ±0.5% | **2.00 µs** (658×) ±0.2% | 2.67 µs (493×) ±0.1% |
| Array.from(querySelectorAll(':nth-child(2n+1)')) | 1.35 ms ±0.7% | **29.3 µs** (46×) ±0.2% | 42.6 µs (32×) ±0.2% |
| Render 100 custom elements with shadow roots | 3.73 ms ±1.6% | 2.46 ms (1.5×) ±3.2% | **549 µs** (6.8×) ±8.2% |
| Build a form of 1,000 labelled inputs | 8.55 ms ±2.0% | 13.5 ms (0.6×) ±3.5% | **511 µs** (17×) ±0.7% |
| Dispatch 10 clicks through 30 ancestors (capture + bubble) | 152 µs ±0.7% | 89.9 µs (1.7×) ±0.1% | **14.2 µs** (11×) ±0.2% |
| getComputedStyle of 100 elements (display, visibility) | 65.5 µs ±0.5% | 21.9 µs (3.0×) ±0.1% | **16.3 µs** (4.0×) ±0.1% |
| getComputedStyle of 100 elements under a 1,200-rule CSS-in-JS sheet | 1.96 ms ±1.9% | 961 µs (2.0×) ±2.5% | **12.8 µs** (153×) ±0.1% |
| Mutate an attribute, then querySelectorAll('[aria-label]') | 719 µs ±0.5% | 680 µs (1.1×) ±2.2% | **57.4 µs** (13×) ±0.2% |

## Benchmarks: react.bench.tsx

Median time per iteration (Vitest bench, warm; ± relative margin of error at 95%), speedup vs jsdom in parentheses.

|  | jsdom 31.0.1 | happy-dom 21.0.4 | ctrl-dom 9e6ef41 | ctrl-dom + its Testing Library 9e6ef41 |
| --- | ---: | ---: | ---: | ---: |
| Render a 20-field form, 10 getByRole({ name }) queries | 4.24 ms ±1.1% | 4.31 ms (1.0×) ±2.2% | 718 µs (5.9×) ±0.5% | **179 µs** (24×) ±1.8% |
| user.type('hello world') into a controlled input | 21.6 ms ±3.2% | 23.6 ms (0.9×) ±2.5% | 941 µs (23×) ±1.2% | **248 µs** (87×) ±0.3% |
| user.click a button 10 times (state updates) | 51.6 ms ±1.4% | 51.9 ms (1.0×) ±1.0% | 1.49 ms (35×) ±1.3% | **220 µs** (234×) ±0.2% |
| Reverse a 500-row keyed list, then getAllByRole('listitem') | 27.2 ms ±1.1% | 53.6 ms (0.5×) ±1.5% | 5.18 ms (5.3×) ±1.4% | **4.43 ms** (6.1×) ±1.3% |
| getByText among 200 table rows | 1.46 ms ±0.5% | 496 µs (2.9×) ±0.6% | 238 µs (6.2×) ±0.1% | **17.1 µs** (86×) ±0.1% |
| Render a 40-field form under a 1,200-rule CSS-in-JS sheet, 5 getByRole queries | 7.07 ms ±1.7% | 87.1 ms (0.1×) ±2.1% | 875 µs (8.1×) ±1.4% | **381 µs** (19×) ±2.0% |
| findByRole after a 20 ms timer | 23.2 ms ±0.8% | 23.0 ms (1.0×) ±0.8% | 131 µs (177×) ±1.3% | **81.2 µs** (285×) ±0.3% |

Notes: the query rows consume the result (`Array.from`), as Testing Library does; happy-dom returns the same cached NodeList until the document changes, and the mutate-then-query row measures a query after a change. ctrl-dom's environment skips idle time on a virtual clock, so `findByRole` after a timer does not wait it out in real time. Contenders sharing a DOM (`sameDomAs`) run the DOM benchmarks once.
