import { expect } from 'vitest';
import type { FakeFetch } from '../support/fake-fetch.js';

/**
 * Invokes an async client call with an already-aborted `AbortSignal` and
 * asserts that it rejects with the exact abort reason without sending a request.
 */
export async function expectAbortedCall(
  fake: FakeFetch,
  invoke: (signal: AbortSignal) => Promise<unknown>,
): Promise<void> {
  const beforeRequests = fake.requests.length;
  const controller = new AbortController();
  const reason = new Error('aborted by caller');
  controller.abort(reason);

  let rejectedWith: unknown;
  let resolved = false;
  try {
    await invoke(controller.signal);
    resolved = true;
  } catch (error: unknown) {
    rejectedWith = error;
  }

  expect(resolved, 'expected call with aborted signal to reject').toBe(false);
  expect(rejectedWith).toBe(reason);
  expect(fake.requests).toHaveLength(beforeRequests);
}
