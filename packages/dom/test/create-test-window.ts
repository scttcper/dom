import { createWindow, currentWindowOrNull, setCurrentWindow, type WindowOptions } from '@ctrl/dom';
import { onTestFinished } from 'vitest';

export function createTestWindow(options?: WindowOptions) {
  const previous = currentWindowOrNull();
  const window = createWindow(options);
  onTestFinished(() => {
    try {
      window.close();
    } finally {
      setCurrentWindow(previous);
    }
  });
  return window;
}
