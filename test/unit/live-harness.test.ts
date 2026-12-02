import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Collection, Singleton } from '../../src/index.js';
import { Transport } from '../../src/transport.js';
import { cleanupCreatedIds, exerciseCollection, exerciseSingleton } from '../support/crud.js';
import { exerciseCollectionWithTagReset } from '../support/crud-credentials.js';
import {
  assertSafeLiveAdminUrl,
  getLivePortOffset,
  isLoopbackHostname,
  liveDblessKong,
  liveKong,
  liveRequestLogPath,
} from '../support/live.js';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const VITEST_ENTRY = fileURLToPath(
  new URL('../../node_modules/vitest/vitest.mjs', import.meta.url),
);

const MANAGED_ENV_KEYS = [
  'KONG_TARGET',
  'KONG_ADMIN_URL',
  'KONG_DBLESS_ADMIN_URL',
  'KONG_PROXY_URL',
  'KONG_UPSTREAM_URL',
  'KONG_UPSTREAM_INTERNAL_URL',
  'KONG_LIVE_ALLOW_REMOTE',
  'KONG_TEST_PORT_OFFSET',
] as const;

const savedEnv = new Map<string, string | undefined>();

function setEnv(overrides: Partial<Record<(typeof MANAGED_ENV_KEYS)[number], string | undefined>>) {
  for (const key of MANAGED_ENV_KEYS) {
    if (!savedEnv.has(key)) {
      savedEnv.set(key, process.env[key]);
    }
    const next = overrides[key];
    if (next === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = next;
    }
  }
}

afterEach(() => {
  for (const [key, value] of savedEnv.entries()) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  savedEnv.clear();
  vi.restoreAllMocks();
});

function baseLiveEnv(
  adminUrl = 'http://127.0.0.1:18001',
  dblessAdminUrl = 'http://127.0.0.1:18002',
) {
  return {
    KONG_TARGET: 'oss-3.9',
    KONG_ADMIN_URL: adminUrl,
    KONG_DBLESS_ADMIN_URL: dblessAdminUrl,
    KONG_PROXY_URL: 'http://127.0.0.1:18000',
    KONG_UPSTREAM_URL: 'http://127.0.0.1:18080',
    KONG_UPSTREAM_INTERNAL_URL: 'http://upstream:8080',
  };
}

describe('live harness guards (vitest projects and loopback Admin URL)', () => {
  it(
    'omits live and live-destructive projects from Vitest unless KONG_LIVE_TESTS=1',
    { timeout: 30_000 },
    () => {
      const envWithoutFlag = { ...process.env };
      delete envWithoutFlag.KONG_LIVE_TESTS;

      const offlineList = spawnSync(process.execPath, [VITEST_ENTRY, 'list'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: envWithoutFlag,
      });
      expect(offlineList.status).toBe(0);
      expect(offlineList.stdout).toContain('test/unit/');
      expect(offlineList.stdout).toContain('test/contract/');
      expect(offlineList.stdout).not.toContain('test/live/');
      expect(offlineList.stdout).not.toContain('test/live-destructive/');

      const liveList = spawnSync(
        process.execPath,
        [VITEST_ENTRY, 'list', '--project', 'live-destructive'],
        {
          cwd: REPO_ROOT,
          encoding: 'utf8',
          env: { ...envWithoutFlag, KONG_LIVE_TESTS: '1' },
        },
      );
      expect(liveList.status).toBe(0);
      expect(liveList.stdout).toContain('test/live-destructive/delete-all.test.ts');
    },
  );

  it('recognises loopback hostnames and rejects non-loopback hosts', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('LOCALHOST')).toBe(true);
    expect(isLoopbackHostname('localhost.')).toBe(true);
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('127.255.0.42')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('[::ffff:7f00:1]')).toBe(true);

    expect(isLoopbackHostname('0.0.0.0')).toBe(false);
    expect(isLoopbackHostname('10.0.0.1')).toBe(false);
    expect(isLoopbackHostname('192.168.1.5')).toBe(false);
    expect(isLoopbackHostname('kong.prod.example.com')).toBe(false);
    expect(isLoopbackHostname('localhost.example.com')).toBe(false);
    expect(isLoopbackHostname('127.0.0.1.nip.io')).toBe(false);
    expect(isLoopbackHostname('[::]')).toBe(false);
    expect(isLoopbackHostname('[fe80::1]')).toBe(false);
  });

  it('allows liveKong() and liveDblessKong() for loopback Admin URLs', () => {
    for (const url of [
      'http://127.0.0.1:18001',
      'http://localhost:18001',
      'http://[::1]:18001',
      'http://[::ffff:127.0.0.1]:18001',
    ]) {
      setEnv(baseLiveEnv(url, url));
      expect(() => liveKong()).not.toThrow();
      expect(() => liveDblessKong()).not.toThrow();
    }
  });

  it('refuses non-loopback Admin URLs in liveKong() and liveDblessKong() unless KONG_LIVE_ALLOW_REMOTE=1', () => {
    setEnv(baseLiveEnv('https://kong.prod.example.com:8444', 'http://127.0.0.1:18002'));
    expect(() => liveKong()).toThrow(/non-loopback KONG_ADMIN_URL host "kong\.prod\.example\.com"/);
    expect(() => liveKong()).toThrow(/KONG_LIVE_ALLOW_REMOTE=1/);
    expect(() => liveKong()).toThrow(/delete gateway entities/);

    setEnv(baseLiveEnv('http://127.0.0.1:18001', 'http://10.0.0.9:8001'));
    expect(() => liveDblessKong()).toThrow(/non-loopback KONG_DBLESS_ADMIN_URL host "10\.0\.0\.9"/);

    setEnv({
      ...baseLiveEnv('https://kong.prod.example.com:8444', 'http://10.0.0.9:8001'),
      KONG_LIVE_ALLOW_REMOTE: '1',
    });
    expect(() => liveKong()).not.toThrow();
    expect(() => liveDblessKong()).not.toThrow();
  });

  it('rejects malformed URLs in assertSafeLiveAdminUrl without echoing secrets', () => {
    setEnv({});
    expect(() => {
      assertSafeLiveAdminUrl('not-a-url');
    }).toThrow(/not a valid URL/);
  });
});

describe('port offset validation and request-log file naming', () => {
  it('embeds KONG_TEST_PORT_OFFSET in liveRequestLogPath and rejects non-multiples of 200', () => {
    setEnv({});
    expect(getLivePortOffset()).toBe(0);
    expect(liveRequestLogPath('oss-3.9')).toMatch(/coverage[\\/]live-requests-oss-3\.9-0\.jsonl$/);

    setEnv({ KONG_TEST_PORT_OFFSET: '2800' });
    expect(getLivePortOffset()).toBe(2800);
    expect(liveRequestLogPath('ee-3.14')).toMatch(
      /coverage[\\/]live-requests-ee-3\.14-2800\.jsonl$/,
    );

    for (const bad of ['1', '100', '201', '-200', 'abc']) {
      setEnv({ KONG_TEST_PORT_OFFSET: bad });
      expect(() => getLivePortOffset()).toThrow(/multiple of 200/);
    }
  });
});

interface FakeEntity {
  id: string;
  name: string;
  tags: string[] | null;
}

interface FakeInput {
  name: string;
  tags?: string[] | null;
}

function jsonResponse(status: number, body?: unknown): Response {
  if (status === 204) {
    return new Response(null, { status });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeFakeCollection(options: {
  upsertReturnsNewId?: boolean;
  failOnUpdateStatus?: number;
  failOnDeleteStatus?: number;
}): { collection: Collection<FakeEntity, FakeInput>; deletedIds: string[] } {
  const store = new Map<string, FakeEntity>();
  const deletedIds: string[] = [];
  let seq = 0;

  const fetchImpl: typeof globalThis.fetch = (input, init) => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method ?? 'GET').toUpperCase();
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    const parsedBody = rawBody ? (JSON.parse(rawBody) as Partial<FakeInput>) : undefined;

    if (url.pathname === '/items' && method === 'POST') {
      const entity: FakeEntity = {
        id: `ent-${++seq}`,
        name: parsedBody?.name ?? '',
        tags: parsedBody?.tags ?? null,
      };
      store.set(entity.id, entity);
      return Promise.resolve(jsonResponse(201, entity));
    }

    if (url.pathname === '/items' && method === 'GET') {
      const all = [...store.values()];
      const offsetParam = url.searchParams.get('offset');
      const offsetIndex = offsetParam ? Number(offsetParam) : 0;
      const sizeParam = url.searchParams.get('size');
      const size = sizeParam ? Number(sizeParam) : all.length;
      const slice = all.slice(offsetIndex, offsetIndex + size);
      const nextOffset =
        offsetIndex + slice.length < all.length ? String(offsetIndex + slice.length) : null;
      return Promise.resolve(
        jsonResponse(200, {
          data: slice,
          ...(nextOffset
            ? { offset: nextOffset, next: `/items?offset=${nextOffset}` }
            : { next: null }),
        }),
      );
    }

    const match = /^\/items\/([^/]+)$/.exec(url.pathname);
    if (match) {
      const key = decodeURIComponent(match[1]!);
      const existing = [...store.values()].find((e) => e.id === key || e.name === key);

      if (method === 'GET') {
        if (!existing) {
          return Promise.resolve(jsonResponse(404, { message: 'Not found' }));
        }
        return Promise.resolve(jsonResponse(200, existing));
      }

      if (method === 'PATCH') {
        if (options.failOnUpdateStatus) {
          return Promise.resolve(
            jsonResponse(options.failOnUpdateStatus, { message: 'update boom' }),
          );
        }
        if (!existing) {
          return Promise.resolve(jsonResponse(404, { message: 'Not found' }));
        }
        const updated: FakeEntity = {
          ...existing,
          name: parsedBody?.name ?? existing.name,
          tags: parsedBody?.tags === undefined ? existing.tags : parsedBody.tags,
        };
        store.set(updated.id, updated);
        return Promise.resolve(jsonResponse(200, updated));
      }

      if (method === 'PUT') {
        const id = options.upsertReturnsNewId ? `ent-${++seq}` : (existing?.id ?? `ent-${++seq}`);
        const replaced: FakeEntity = {
          id,
          name: parsedBody?.name ?? '',
          tags: parsedBody?.tags ?? null,
        };
        store.set(id, replaced);
        return Promise.resolve(jsonResponse(200, replaced));
      }

      if (method === 'DELETE') {
        deletedIds.push(key);
        if (options.failOnDeleteStatus) {
          return Promise.resolve(
            jsonResponse(options.failOnDeleteStatus, { message: 'delete boom' }),
          );
        }
        store.delete(key);
        return Promise.resolve(jsonResponse(204));
      }
    }

    return Promise.resolve(jsonResponse(404, { message: 'Unhandled route' }));
  };

  const transport = new Transport({ adminUrl: 'http://127.0.0.1:8001', fetch: fetchImpl });
  return { collection: new Collection<FakeEntity, FakeInput>(transport, '/items'), deletedIds };
}

describe('CRUD test helpers (PUT identity assertion and cleanup error handling)', () => {
  it('fails exerciseCollection when PUT returns a different entity id and cleans up both ids', async () => {
    const { collection, deletedIds } = makeFakeCollection({ upsertReturnsNewId: true });

    await expect(
      exerciseCollection(collection)({
        makeCreateInput: (tag) => ({ name: `item-${Math.random()}`, tags: tag ? [tag] : null }),
        update: {
          patch: { name: 'patched' },
          assertUpdated: (updated) => {
            expect(updated.name).toBe('patched');
          },
        },
        upsert: {
          makeInput: (current) => ({ name: current.name }),
          assertUpserted: (upserted) => {
            expect(upserted.tags).toBeNull();
          },
        },
      }),
    ).rejects.toThrow(/ent-1/);

    expect(deletedIds).toContain('ent-1');
    expect(deletedIds).toContain('ent-4');
  });

  it('fails exerciseCollectionWithTagReset when PUT returns a different entity id', async () => {
    const { collection, deletedIds } = makeFakeCollection({ upsertReturnsNewId: true });

    await expect(
      exerciseCollectionWithTagReset(collection)({
        makeCreateInput: (tag) => ({ name: `cred-${Math.random()}`, tags: [tag] }),
        update: {
          patch: { name: 'patched' },
          assertUpdated: (updated) => {
            expect(updated.name).toBe('patched');
          },
        },
        upsert: {
          makeInput: (current) => ({ name: current.name }),
          assertUpserted: (upserted) => {
            expect(upserted.name).toBe('patched');
          },
        },
      }),
    ).rejects.toThrow(/ent-1/);

    expect(deletedIds).toContain('ent-1');
    expect(deletedIds).toContain('ent-2');
  });

  it('fails exerciseSingleton when PUT returns a different entity id', async () => {
    let current: FakeEntity = { id: 'single-1', name: 'init', tags: ['a'] };
    const fetchImpl: typeof globalThis.fetch = (_input, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : undefined;
      const parsedBody = rawBody ? (JSON.parse(rawBody) as Partial<FakeInput>) : undefined;
      if (method === 'GET') {
        return Promise.resolve(jsonResponse(200, current));
      }
      if (method === 'PATCH') {
        current = { ...current, name: parsedBody?.name ?? current.name };
        return Promise.resolve(jsonResponse(200, current));
      }
      if (method === 'PUT') {
        current = { id: 'single-2', name: parsedBody?.name ?? '', tags: null };
        return Promise.resolve(jsonResponse(200, current));
      }
      return Promise.resolve(jsonResponse(404, { message: 'Not found' }));
    };
    const transport = new Transport({ adminUrl: 'http://127.0.0.1:8001', fetch: fetchImpl });
    const singleton = new Singleton<FakeEntity, FakeInput>(transport, '/parent/item');

    await expect(
      exerciseSingleton(singleton)({
        assertInitial: (entity) => {
          expect(entity.name).toBe('init');
        },
        update: {
          patch: { name: 'patched' },
          assertUpdated: (updated) => {
            expect(updated.name).toBe('patched');
          },
        },
        upsert: {
          makeInput: (entity) => ({ name: entity.name }),
          assertUpserted: (upserted) => {
            expect(upserted.tags).toBeNull();
          },
        },
      }),
    ).rejects.toThrow(/single-1/);
  });

  it('preserves the original test error when cleanup also fails and still cleans up all ids', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { collection, deletedIds } = makeFakeCollection({
      failOnUpdateStatus: 400,
      failOnDeleteStatus: 500,
    });

    await expect(
      exerciseCollection(collection)({
        makeCreateInput: (tag) => ({ name: 'item', tags: tag ? [tag] : null }),
        update: {
          patch: { name: 'patched' },
          assertUpdated: () => {},
        },
        upsert: {
          makeInput: (current) => ({ name: current.name }),
          assertUpserted: () => {},
        },
      }),
    ).rejects.toThrow(/400 update boom/);

    expect(deletedIds).toEqual(['ent-1']);
    expect(errorSpy).toHaveBeenCalledOnce();
  });

  it('preserves the original test error in exerciseCollectionWithTagReset when cleanup fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { collection, deletedIds } = makeFakeCollection({
      failOnUpdateStatus: 400,
      failOnDeleteStatus: 500,
    });

    await expect(
      exerciseCollectionWithTagReset(collection)({
        makeCreateInput: (tag) => ({ name: 'cred', tags: [tag] }),
        update: {
          patch: { name: 'patched' },
          assertUpdated: () => {},
        },
        upsert: {
          makeInput: (current) => ({ name: current.name }),
          assertUpserted: () => {},
        },
      }),
    ).rejects.toThrow(/400 update boom/);

    expect(deletedIds).toEqual(['ent-1']);
    expect(errorSpy).toHaveBeenCalledOnce();
  });

  it('surfaces cleanup errors when the test body succeeded while still attempting every id', async () => {
    const attempted: string[] = [];
    await expect(
      cleanupCreatedIds(
        ['a', 'b', 'c'],
        (id) => {
          attempted.push(id);
          if (id === 'a' || id === 'c') {
            return Promise.reject(new Error(`failed ${id}`));
          }
          return Promise.resolve();
        },
        { hasPrimaryError: false, primaryError: undefined },
      ),
    ).rejects.toBeInstanceOf(AggregateError);

    expect(attempted).toEqual(['a', 'b', 'c']);
  });
});
