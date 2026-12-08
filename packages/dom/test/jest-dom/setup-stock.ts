import { afterAll, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import './setup-upstream-cleanup.ts';

// Ported upstream suites call `jest.fn()` / `jest.spyOn()`.
(globalThis as any).jest = vi;

// Query matcher snapshots contain highlighted prettyDOM output.
vi.stubEnv('COLORS', 'true');
afterAll(() => vi.unstubAllEnvs());
