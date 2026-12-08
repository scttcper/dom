/**
 * Nullable node arguments and attributes (`Node?`, `Element?`) given `undefined`: WebIDL converts
 * it to null, so each call behaves exactly as with null instead of dereferencing `undefined`.
 * Differential against jsdom where it implements the member.
 *
 * Regression for https://github.com/scttcper/dom/issues/6: Fluent UI's `@fluentui/merge-styles`
 * calls `head.contains(head.childNodes[0])` on an empty <head>, then `insertBefore`.
 *
 * Spec: Web IDL §3.2 "JavaScript binding", DOM Standard §4.4 "Interface Node", §4.2.6 "Mixin
 * ParentNode", Selection API, HTML §4.9.1 "The table element"
 *   - nullable conversion (step 3: undefined or null → null): https://webidl.spec.whatwg.org/#js-to-nullable
 *   - a missing required argument throws (overload resolution step 4): https://webidl.spec.whatwg.org/#dfn-overload-resolution-algorithm
 *   - contains: https://dom.spec.whatwg.org/#dom-node-contains
 *   - isEqualNode: https://dom.spec.whatwg.org/#dom-node-isequalnode
 *   - isSameNode: https://dom.spec.whatwg.org/#dom-node-issamenode
 *   - insertBefore: https://dom.spec.whatwg.org/#dom-node-insertbefore
 *   - moveBefore: https://dom.spec.whatwg.org/#dom-parentnode-movebefore
 *   - Selection.collapse / setPosition: https://w3c.github.io/selection-api/#dom-selection-collapse
 *   - table caption / tHead / tFoot setters: https://html.spec.whatwg.org/#dom-table-caption
 */
import { describe, expect, test } from 'vitest';
import { createWindow } from '@ctrl/dom';
import { describeNode, differential, type AnyWindow } from '../../../../tests/compat/src/harness.ts';

const children = (n: AnyWindow) => [...n.childNodes].map((c: AnyWindow) => describeNode(c));

describe('Node — https://dom.spec.whatwg.org/#interface-node', () => {
  differential(
    'contains(undefined) is false, like contains(null) (https://dom.spec.whatwg.org/#dom-node-contains)',
    (w) => {
      const head = w.document.createElement('head');
      // @fluentui/merge-styles: `head.childNodes[0]` is undefined while <head> is empty.
      return [head.contains(undefined), head.contains(head.childNodes[0]), w.document.body.contains(undefined)];
    },
  );

  differential(
    'isEqualNode(undefined) is false, like isEqualNode(null) (https://dom.spec.whatwg.org/#dom-node-isequalnode)',
    (w) => w.document.createElement('p').isEqualNode(undefined),
  );

  differential(
    'isSameNode(undefined) is false, like isSameNode(null) (https://dom.spec.whatwg.org/#dom-node-issamenode)',
    (w) => w.document.createElement('p').isSameNode(undefined),
  );

  differential(
    'insertBefore(node, undefined) appends, like a null child (https://dom.spec.whatwg.org/#dom-node-insertbefore)',
    (w) => {
      const d = w.document;
      const parent = d.createElement('head');
      parent.append(d.createElement('meta'));
      const style = d.createElement('style');
      const returned = parent.insertBefore(style, undefined);
      return { children: children(parent), returnsNode: returned === style };
    },
  );

  // A nullable argument is still required: only an explicit undefined converts to null. Messages
  // are jsdom's. WPT dom/nodes/Node-insertBefore.html pins the insertBefore row.
  type Untyped = { contains(): boolean; isEqualNode(): boolean; insertBefore(node: unknown): unknown };
  const div = () => createWindow().document.createElement('div') as unknown as Untyped;
  test.each([
    [
      'contains',
      () => div().contains(),
      "Failed to execute 'contains' on 'Node': 1 argument required, but only 0 present.",
    ],
    [
      'isEqualNode',
      () => div().isEqualNode(),
      "Failed to execute 'isEqualNode' on 'Node': 1 argument required, but only 0 present.",
    ],
    [
      'insertBefore',
      () => div().insertBefore(div()),
      "Failed to execute 'insertBefore' on 'Node': 2 arguments required, but only 1 present.",
    ],
  ])(
    '%s with its Node? argument missing throws a TypeError (https://webidl.spec.whatwg.org/#dfn-overload-resolution-algorithm step 4)',
    (_, call, message) => {
      expect(call).toThrow(new TypeError(message));
    },
  );
});

describe('ParentNode — https://dom.spec.whatwg.org/#interface-parentnode', () => {
  // jsdom 26 and 30 have no moveBefore: pinned to the spec steps.
  test('moveBefore(node, undefined) moves the node to the end, like a null child (https://dom.spec.whatwg.org/#dom-parentnode-movebefore)', () => {
    const d = createWindow().document;
    const parent = d.body!.appendChild(d.createElement('div'));
    parent.innerHTML = '<a></a><b></b><i></i>';
    parent.moveBefore(parent.firstChild!, undefined as never);
    expect(parent.innerHTML).toBe('<b></b><i></i><a></a>');
  });
});

describe('Selection — https://w3c.github.io/selection-api/#selection-interface', () => {
  for (const method of ['collapse', 'setPosition']) {
    differential(
      `${method}(undefined) removes all ranges, like ${method}(null) (https://w3c.github.io/selection-api/#dom-selection-collapse step 1)`,
      (w) => {
        const d = w.document;
        d.body.textContent = 'text';
        const selection = w.getSelection();
        selection.collapse(d.body, 0);
        const before = selection.rangeCount;
        selection[method](undefined);
        return { before, after: selection.rangeCount };
      },
    );
  }
});

describe('the table element — https://html.spec.whatwg.org/#the-table-element', () => {
  for (const attribute of ['caption', 'tHead', 'tFoot']) {
    differential(
      `setting ${attribute} to undefined removes the current one, like null (https://html.spec.whatwg.org/#dom-table-${attribute.toLowerCase()})`,
      (w) => {
        const table = w.document.createElement('table');
        table.innerHTML = '<caption>c</caption><thead></thead><tbody></tbody><tfoot></tfoot>';
        table[attribute] = undefined;
        return { children: children(table), value: table[attribute] };
      },
    );
  }
});
