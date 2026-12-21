import { act } from '@testing-library/react';
import { vi } from 'vitest';

/**
 * `vi.resetModules()`, after the dynamic imports still in flight have landed.
 *
 * The reset empties the module cache, including the entries of modules that are half
 * evaluated. An `import()` that something started and nobody awaited (a deployment's
 * `index.js` may begin one while it is evaluated, to warm a page's chunk) can therefore
 * finish after the reset and put a module bound to the configuration of the previous test
 * back in the cache, where the next `await import(...)` finds it instead of re-evaluating
 * it against the mock it has just registered. On a slow runner that is a test that
 * sees the real configuration while asserting about a mocked one.
 *
 * Every test that resets the modules to mock `../deployment` calls this instead.
 */
export async function resetModules() {
  // Inside `act`: a lazy page whose chunk lands now was started by the test before, and
  // its update is that test's, not one the next test should be blamed for.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  vi.resetModules();
}
