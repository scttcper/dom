import assert from "node:assert/strict";

let savedDocument: unknown;

/** Check the same registration whichever file node:test loads first. */
export function reportRegistration(fixture: string, document: unknown): void {
  if (process.env.EXPECT_SHARED_REGISTRATION !== "1") return;
  assert.ok(document);
  if (savedDocument === undefined) {
    savedDocument = document;
    console.log(`node registration ${fixture} pid=${process.pid} document=saved`);
  } else {
    assert.equal(document, savedDocument);
    console.log(`node registration ${fixture} pid=${process.pid} document=shared`);
  }
}
