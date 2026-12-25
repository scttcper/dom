/**
 * Random programs of messages and timers for the virtual clock's tests, with the outcome Node's
 * event loop gives them: everything a task starts through message channels, immediates and
 * microtasks has run before the next timer, when timers are far apart
 * (https://html.spec.whatwg.org/#event-loop-processing-model). The outcome is worked out by a queue
 * while the program is made, without a clock, a port or an event loop.
 */

export interface Step {
  id: number;
  kind: (typeof KINDS)[number];
  /** timer: how many units from now it is due. */
  wait: number;
  /** post, listen: which of the program's shared channels. */
  channel: number;
  /** post: messages in one go; pingpong: hops. */
  count: number;
  /** What runs when the step's timer, last message or turn does. */
  next: Step[];
}

export interface Program {
  first: Step[];
  /** The ids that run between one timer and the next, sorted; each list but the first starts with its timer. */
  expected: number[][];
  /** Units after which every timer has fired. */
  end: number;
}

const KINDS = [
  "timer",
  "post",
  "listen",
  "oneshot",
  "pingpong",
  "nested",
  "immediate",
  "microtask",
  "loopTurn",
  "yield",
] as const;

function random(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

export function makeProgram(seed: number, size: number): Program {
  const pick = random(seed);
  const channels = Array.from({ length: 4 }, () => ({ listening: false, held: [] as Step[] }));
  const dues = new Set<number>();
  let timers: Array<{ due: number; step: Step }> = [];
  const ready: Step[] = [];
  let left = size;
  let now = 0;

  const make = (): Step[] => {
    const steps: Step[] = [];
    for (let n = 1 + pick(4); n > 0 && left > 0; n--) {
      const kind = KINDS[pick(KINDS.length)]!;
      const count = pick(20) === 0 ? 3_000 : 1 + pick(8);
      const step: Step = { id: left--, kind, wait: 0, channel: pick(channels.length), count, next: [] };
      const channel = channels[step.channel]!;
      if (kind === "timer") {
        let due = now + 1 + pick(10);
        while (dues.has(due)) due++;
        dues.add(due);
        step.wait = due - now;
        timers.push({ due, step });
      } else if (kind === "listen") {
        channel.listening = true;
        ready.push(...channel.held.splice(0));
      } else if (kind === "post" && !channel.listening) {
        channel.held.push(step);
      } else {
        ready.push(step);
      }
      steps.push(step);
    }
    return steps;
  };

  const expected: number[][] = [[]];
  const first = make();
  for (;;) {
    for (let step = ready.shift(); step !== undefined; step = ready.shift()) {
      expected.at(-1)!.push(step.id);
      step.next = make();
    }
    timers = timers.toSorted((a, b) => a.due - b.due);
    const timer = timers.shift();
    if (timer === undefined) break;
    now = timer.due;
    expected.push([timer.step.id]);
    timer.step.next = make();
  }
  return { first, expected: expected.map(normalize), end: now + 1 };
}

/** The timer first; what follows it in no particular order: channels run side by side. */
function normalize(ids: number[], i: number): number[] {
  return i === 0 ? ids.toSorted((a, b) => a - b) : [ids[0]!, ...ids.slice(1).toSorted((a, b) => a - b)];
}

export interface Loop {
  setTimeout: (callback: () => void, ms: number) => unknown;
  /** Milliseconds of a unit. */
  unit: number;
  loopTurn: (resolve: () => void) => void;
  yieldZeroDelay: (resolve: () => void) => void;
}

/** Run `program` on real channels and `loop`'s timers: what ran between one timer and the next. */
export async function runProgram(program: Program, loop: Loop): Promise<number[][]> {
  const log: number[][] = [[]];
  const channels: MessageChannel[] = [];
  const shared = (i: number) => (channels[i] ??= new MessageChannel());
  const done = (step: Step) => {
    log.at(-1)!.push(step.id);
    run(step.next);
  };
  const starts: Record<Step["kind"], (step: Step) => void> = {
    timer: (step) =>
      loop.setTimeout(() => {
        log.push([]);
        done(step);
      }, step.wait * loop.unit),
    post(step) {
      const { port2 } = shared(step.channel);
      for (let i = 1; i < step.count; i++) port2.postMessage(null);
      port2.postMessage(step);
    },
    // Whatever was posted so far has been waiting for this.
    listen: (step) =>
      (shared(step.channel).port1.onmessage = ({ data }) => {
        if (data !== null) done(data as Step);
      }),
    // A task of its own, as schedulers make them; it ends when the other port hears of the close.
    oneshot(step) {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => port1.close();
      port2.addEventListener("close", () => done(step));
      port2.postMessage(null);
    },
    pingpong(step) {
      const { port1, port2 } = new MessageChannel();
      port2.onmessage = ({ data }) => port2.postMessage(data);
      port1.onmessage = ({ data }) => {
        if (data < step.count) return port1.postMessage(data + 1);
        port1.close();
        done(step);
      };
      port1.postMessage(1);
    },
    // Each message's handler makes the next channel.
    nested(step) {
      const hop = (n: number) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          port1.close();
          if (n === 0) done(step);
          else hop(n - 1);
        };
        port2.postMessage(null);
      };
      hop(step.count % 10);
    },
    immediate: (step) => setImmediate(done, step),
    microtask: (step) => queueMicrotask(() => done(step)),
    loopTurn: (step) => loop.loopTurn(() => done(step)),
    yield: (step) => loop.yieldZeroDelay(() => done(step)),
  };
  const run = (steps: Step[]) => {
    for (const step of steps) starts[step.kind](step);
  };
  const end = new Promise<void>((resolve) => loop.setTimeout(resolve, program.end * loop.unit));
  run(program.first);
  await end;
  for (const channel of channels) channel?.port1.close();
  return log.map(normalize);
}
