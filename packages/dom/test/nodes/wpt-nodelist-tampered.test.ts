/**
 * Static NodeList with a tampered `length` getter — web-platform-tests
 * dom/nodes/NodeList-static-length-getter-tampered-*. The third fixture changes the shared
 * NodeList.prototype; restore the original getter after it runs.
 *
 * Spec: https://dom.spec.whatwg.org/#interface-nodelist and
 * https://webidl.spec.whatwg.org/#es-iterable (Array.prototype iteration methods)
 * Original tests: https://github.com/web-platform-tests/wpt/tree/master/dom/nodes
 */
import { NodeList } from '@ctrl/dom';
import { defineWPT, wptFiles } from '../wpt/harness.ts';

for (const f of wptFiles('dom/nodes')) {
  if (!f.includes('NodeList-static-length-getter-tampered-') || f.includes('indexOf')) continue;
  defineWPT(f, '', f.endsWith('-3.html') ? { setup: preserveNodeListLength } : {});
}

function preserveNodeListLength(): Disposable {
  const descriptor = Object.getOwnPropertyDescriptor(NodeList.prototype, 'length')!;
  return {
    [Symbol.dispose]() {
      Object.defineProperty(NodeList.prototype, 'length', descriptor);
    },
  };
}
