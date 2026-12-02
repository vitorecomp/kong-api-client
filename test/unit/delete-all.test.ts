import { describe, expect, expectTypeOf, it } from 'vitest';
import { runDeleteAll } from '../../src/apply/delete-all.js';
import {
  Collection,
  Kong,
  KongError,
  KongHttpError,
  KongResources,
  Transport,
  type DeleteAllCollection,
  type DeleteAllOptions,
  type DeleteAllResult,
} from '../../src/index.js';
import { createFakeFetch } from '../support/fake-fetch.js';
import { expectAbortedCall } from './abort-helper.js';

describe('Kong.deleteAll unit tests', () => {
  it('covers every top-level Collection property on KongResources', async () => {
    const fake = createFakeFetch();
    const resources = new KongResources(
      new Transport({ adminUrl: 'http://localhost:8001', fetch: fake.fetch }),
    );

    const collectionProps = Object.entries(resources)
      .filter(([, value]) => value instanceof Collection)
      .map(([name]) => name)
      .sort();

    expect(collectionProps.length).toBeGreaterThan(0);
    for (let i = 0; i < collectionProps.length; i += 1) {
      fake.json({ data: [], next: null });
    }

    const result = await runDeleteAll(resources, { confirm: 'delete-everything' });
    expectTypeOf(result).toEqualTypeOf<DeleteAllResult>();
    expectTypeOf(result.deleted).toEqualTypeOf<Record<DeleteAllCollection, number>>();
    expectTypeOf(result.skipped).toEqualTypeOf<DeleteAllCollection[]>();
    expect(Object.keys(result.deleted).sort()).toEqual(collectionProps);
    expect(result.skipped).toEqual([]);
  });

  it('throws KongError before making any request when confirmation is missing or wrong', async () => {
    const fake = createFakeFetch();
    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

    await expect(kong.deleteAll(undefined as unknown as DeleteAllOptions)).rejects.toThrow(
      KongError,
    );
    await expect(kong.deleteAll({} as unknown as DeleteAllOptions)).rejects.toThrow(KongError);
    await expect(
      kong.deleteAll({ confirm: 'nope' } as unknown as DeleteAllOptions),
    ).rejects.toThrow(KongError);
    expect(fake.requests).toHaveLength(0);
  });

  it('deletes every first-class collection in exact reverse dependency order across multiple pages', async () => {
    const fake = createFakeFetch();

    // 1. plugins (2 items on page 1, 1 item on page 2, then empty)
    fake
      .json({ data: [{ id: 'p1' }, { id: 'p2' }], offset: 'o1' })
      .empty(204)
      .empty(204)
      .json({ data: [{ id: 'p3' }], next: null })
      .empty(204)
      .json({ data: [], next: null });

    // 2. oauth2Tokens (1 item, then empty)
    fake
      .json({ data: [{ id: 'ot1' }], next: null })
      .empty(204)
      .json({ data: [], next: null });

    // 3. routes (1 item, then empty)
    fake
      .json({ data: [{ id: 'r1' }], next: null })
      .empty(204)
      .json({ data: [], next: null });

    // 4. services (1 item, then empty)
    fake
      .json({ data: [{ id: 's1' }], next: null })
      .empty(204)
      .json({ data: [], next: null });

    // 5..20: remaining 16 resources empty
    for (let i = 0; i < 16; i += 1) {
      fake.json({ data: [], next: null });
    }

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.deleteAll({ confirm: 'delete-everything' });

    expect(result).toEqual({
      deleted: {
        plugins: 3,
        oauth2Tokens: 1,
        routes: 1,
        services: 1,
        snis: 0,
        upstreams: 0,
        acls: 0,
        basicAuths: 0,
        hmacAuths: 0,
        jwts: 0,
        keyAuths: 0,
        oauth2: 0,
        consumers: 0,
        keys: 0,
        keySets: 0,
        certificates: 0,
        caCertificates: 0,
        vaults: 0,
        sessions: 0,
        acmeStorage: 0,
      },
      skipped: [],
    });

    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /plugins',
      'DELETE /plugins/p1',
      'DELETE /plugins/p2',
      'GET /plugins',
      'DELETE /plugins/p3',
      'GET /plugins',
      'GET /oauth2_tokens',
      'DELETE /oauth2_tokens/ot1',
      'GET /oauth2_tokens',
      'GET /routes',
      'DELETE /routes/r1',
      'GET /routes',
      'GET /services',
      'DELETE /services/s1',
      'GET /services',
      'GET /snis',
      'GET /upstreams',
      'GET /acls',
      'GET /basic-auths',
      'GET /hmac-auths',
      'GET /jwts',
      'GET /key-auths',
      'GET /oauth2',
      'GET /consumers',
      'GET /keys',
      'GET /key-sets',
      'GET /certificates',
      'GET /ca_certificates',
      'GET /vaults',
      'GET /sessions',
      'GET /acme_storage',
    ]);
  });

  it('skips collections whose list endpoint answers 404 and reports them in skipped', async () => {
    const fake = createFakeFetch();
    const skippedPaths = new Set([
      '/oauth2_tokens',
      '/acls',
      '/basic-auths',
      '/hmac-auths',
      '/jwts',
      '/oauth2',
      '/sessions',
      '/acme_storage',
    ]);
    const deletedPaths = new Set<string>();

    for (let i = 0; i < 22; i += 1) {
      fake.handler((req) => {
        const pathname = new URL(req.url).pathname;
        if (req.method === 'GET' && skippedPaths.has(pathname)) {
          return new Response(JSON.stringify({ message: 'Not found' }), {
            status: 404,
            statusText: 'Not Found',
            headers: { 'content-type': 'application/json' },
          });
        }
        if (req.method === 'GET' && pathname === '/services' && !deletedPaths.has('/services/s1')) {
          return new Response(JSON.stringify({ data: [{ id: 's1' }], next: null }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (req.method === 'DELETE') {
          deletedPaths.add(pathname);
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ data: [], next: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });
    }

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.deleteAll({ confirm: 'delete-everything' });

    expect(result.deleted.services).toBe(1);
    expect(result.deleted.oauth2Tokens).toBe(0);
    expect(result.deleted.acmeStorage).toBe(0);
    expect(result.skipped).toEqual([
      'oauth2Tokens',
      'acls',
      'basicAuths',
      'hmacAuths',
      'jwts',
      'oauth2',
      'sessions',
      'acmeStorage',
    ]);
  });

  it('rethrows non-404 errors from collection list calls', async () => {
    const fake = createFakeFetch()
      .json({ data: [], next: null })
      .json({ message: 'Internal Server Error' }, 500, { statusText: 'Internal Server Error' });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    await expect(kong.deleteAll({ confirm: 'delete-everything' })).rejects.toMatchObject({
      name: 'KongHttpError',
      status: 500,
    });
    expect(fake.requests).toHaveLength(2);
  });

  it('throws KongError instead of looping when a deleted entity keeps reappearing', async () => {
    const fake = createFakeFetch()
      .json({ data: [{ id: 'stuck-1' }], next: null })
      .empty(204)
      .json({ data: [{ id: 'stuck-1' }], next: null });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const promise = kong.deleteAll({ confirm: 'delete-everything' });

    await expect(promise).rejects.toBeInstanceOf(KongError);
    await expect(promise).rejects.not.toBeInstanceOf(KongHttpError);
    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /plugins',
      'DELETE /plugins/stuck-1',
      'GET /plugins',
    ]);
  });

  it('skips already-deleted items on a subsequent page and throws once no new items remain', async () => {
    const fake = createFakeFetch()
      .json({ data: [{ id: 'stuck-1' }, { id: 'ok-1' }], next: null })
      .empty(204)
      .empty(204)
      .json({ data: [{ id: 'stuck-1' }, { id: 'ok-2' }], next: null })
      .empty(204)
      .json({ data: [{ id: 'stuck-1' }], next: null });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    await expect(kong.deleteAll({ confirm: 'delete-everything' })).rejects.toThrow(KongError);
    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /plugins',
      'DELETE /plugins/stuck-1',
      'DELETE /plugins/ok-1',
      'GET /plugins',
      'DELETE /plugins/ok-2',
      'GET /plugins',
    ]);
  });

  it('rejects deleteAll with pre-aborted AbortSignal before sending any request', async () => {
    const fake = createFakeFetch();
    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

    await expectAbortedCall(fake, (signal) =>
      kong.deleteAll({ confirm: 'delete-everything', signal }),
    );
  });

  it('stops deleteAll before the next delete when AbortSignal aborts mid-run', async () => {
    const controller = new AbortController();
    const reason = new Error('aborted mid-run');
    const fake = createFakeFetch()
      .json({ data: [{ id: 'p1' }, { id: 'p2' }], next: null })
      .handler(() => {
        controller.abort(reason);
        return new Response(null, { status: 204 });
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    await expect(
      kong.deleteAll({ confirm: 'delete-everything', signal: controller.signal }),
    ).rejects.toBe(reason);

    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /plugins',
      'DELETE /plugins/p1',
    ]);
  });
});
