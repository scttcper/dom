/**
 * Tables — web-platform-tests html/semantics/tabular-data, run unmodified through
 * test/wpt/harness.ts.
 *
 * Spec: HTML Standard §4.9 "Tabular data" — https://html.spec.whatwg.org/#tables
 *   - table IDL (caption, tHead, tFoot, rows, insertRow): https://html.spec.whatwg.org/#the-table-element
 *   - row and cell indexes: https://html.spec.whatwg.org/#dom-tr-sectionrowindex, https://html.spec.whatwg.org/#dom-tdth-cellindex
 * Original tests: https://github.com/web-platform-tests/wpt/tree/master/html/semantics/tabular-data
 */
import { defineWPT } from "../wpt/harness.ts";

defineWPT("html/semantics/tabular-data/attributes-common-to-td-and-th-elements/cellIndex.html");
defineWPT("html/semantics/tabular-data/historical.html");
defineWPT("html/semantics/tabular-data/processing-model-1/span-limits.html");
defineWPT("html/semantics/tabular-data/the-caption-element/caption_001.html");
defineWPT("html/semantics/tabular-data/the-table-element/caption-methods.html");
defineWPT("html/semantics/tabular-data/the-table-element/createTBody.html");
defineWPT("html/semantics/tabular-data/the-table-element/delete-caption.html");
defineWPT("html/semantics/tabular-data/the-table-element/insertRow-method-01.html");
defineWPT("html/semantics/tabular-data/the-table-element/insertRow-method-02.html");
defineWPT("html/semantics/tabular-data/the-table-element/insertRow-method-03.html");
defineWPT("html/semantics/tabular-data/the-table-element/insertRow-tfoot-before-tbody.html");
defineWPT("html/semantics/tabular-data/the-table-element/parentless-props.html");
defineWPT("html/semantics/tabular-data/the-table-element/remove-row.html");
defineWPT("html/semantics/tabular-data/the-table-element/tBodies.html");
defineWPT("html/semantics/tabular-data/the-table-element/tFoot.html");
defineWPT("html/semantics/tabular-data/the-table-element/tHead.html");
defineWPT("html/semantics/tabular-data/the-table-element/table-insertRow.html");
defineWPT("html/semantics/tabular-data/the-table-element/table-rows-live-move.html");
defineWPT("html/semantics/tabular-data/the-tbody-element/deleteRow.html");
defineWPT("html/semantics/tabular-data/the-tbody-element/insertRow.html");
defineWPT("html/semantics/tabular-data/the-tbody-element/rows.html");
defineWPT("html/semantics/tabular-data/the-tfoot-element/rows.html");
defineWPT("html/semantics/tabular-data/the-thead-element/rows.html");
defineWPT("html/semantics/tabular-data/the-tr-element/cells.html");
defineWPT("html/semantics/tabular-data/the-tr-element/deleteCell.html");
defineWPT("html/semantics/tabular-data/the-tr-element/insertCell.html");
defineWPT("html/semantics/tabular-data/the-tr-element/rowIndex.html");
defineWPT("html/semantics/tabular-data/the-tr-element/sectionRowIndex.html");
