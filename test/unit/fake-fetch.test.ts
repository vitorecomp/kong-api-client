import { getEventListeners } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  UnexpectedFakeRequestError,
  assertFakeFetchesClean,
  createFakeFetch,
} from '../support/fake-fetch.js';

describe('FakeFetch', () => {
  it('normalizes recorded URLs the same way fetch does', async () => {
    const fake = createFakeFetch().json({ ok: 1 }).json({ ok: 2 }).json({ ok: 3 });

    await fake.fetch('http://localhost:8001/services/..');
    await fake.fetch(new URL('http://localhost:8001/services/.?a=1#frag'));
    await fake.fetch(new Request('http://localhost:8001/routes/a/../b'));

    expect(fake.requests.map((req) => req.url)).toEqual([
      'http://localhost:8001/',
      'http://localhost:8001/services/?a=1#frag',
      'http://localhost:8001/routes/b',
    ]);
  });

  it('rejects queued responses when init.signal is pre-aborted', async () => {
    const fake = createFakeFetch().json({ ok: true });
    const controller = new AbortController();
    const reason = new Error('pre-aborted');
    controller.abort(reason);

    await expect(
      fake.fetch('http://localhost:8001/services', { signal: controller.signal }),
    ).rejects.toBe(reason);
  });

  it('rejects queued responses when init.signal aborts before resolution', async () => {
    const fake = createFakeFetch().json({ ok: true });
    const controller = new AbortController();
    const reason = new Error('aborted in flight');

    const pending = fake.fetch('http://localhost:8001/services', { signal: controller.signal });
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
  });

  it('detaches its abort listener after a queued response resolves', async () => {
    const fake = createFakeFetch().json({ ok: true });
    const controller = new AbortController();

    const response = await fake.fetch('http://localhost:8001/services', {
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });

  it('records unexpected requests and fails cleanliness checks even if the error was caught', async () => {
    const fake = createFakeFetch({ track: false });

    let caught: unknown;
    try {
      await fake.fetch('http://localhost:8001/services', { method: 'POST' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(UnexpectedFakeRequestError);
    expect(fake.unexpectedRequests).toHaveLength(1);
    expect(fake.unexpectedRequests[0]).toMatchObject({
      method: 'POST',
      url: 'http://localhost:8001/services',
    });
    expect(() => {
      assertFakeFetchesClean([fake]);
    }).toThrow(/unexpected request\(s\): POST http:\/\/localhost:8001\/services/);
  });

  it('fails cleanliness checks when queued responses remain unconsumed', () => {
    const fake = createFakeFetch({ track: false }).json({ a: 1 }).empty(204);

    expect(fake.pendingCount).toBe(2);
    expect(() => {
      assertFakeFetchesClean([fake]);
    }).toThrow(/2 leftover queued response\(s\)/);
  });
});
