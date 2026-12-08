import type { Document } from '@ctrl/dom';
import { afterEach, vi } from 'vitest';

declare const document: Document;

// Run cleanup even after assertion failures while keeping the ported tests verbatim.
afterEach(({ task }) => {
  const path = task.file.filepath;
  if (path.endsWith('/upstream/to-have-selection.test.js')) {
    document.getSelection()?.removeAllRanges();
  }
  if (path.endsWith('/upstream/utils.test.js')) {
    vi.restoreAllMocks();
  }
});
