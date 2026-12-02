import { inspect } from 'node:util';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { runApply } from '../../src/apply/apply.js';
import {
  Kong,
  KongApplyError,
  KongHttpError,
  type ApplyChange,
  type ApplyConfig,
  type ApplyOptions,
  type ApplyResult,
} from '../../src/index.js';
import { createFakeFetch } from '../support/fake-fetch.js';

const MANAGED = 'managed-by:kong-api-client';

async function captureApplyError(promise: Promise<unknown>): Promise<KongApplyError> {
  let captured: unknown;
  await expect(
    promise.catch((error: unknown) => {
      captured = error;
      throw error;
    }),
  ).rejects.toBeInstanceOf(KongApplyError);
  if (!(captured instanceof KongApplyError)) {
    throw new Error('Expected KongApplyError');
  }
  return captured;
}

describe('Kong.apply unit tests', () => {
  it('creates all 10 resource types in dependency order using PUT (and POST for targets)', async () => {
    const fake = createFakeFetch()
      .json({ message: 'Not found' }, 404)
      .json({ id: 'cert-1', cert: 'CERT', key: 'KEY', tags: [MANAGED] })
      .json({ message: 'Not found' }, 404)
      .json({ id: 'ca-1', cert: 'CA', tags: [MANAGED] })
      .json({ message: 'Not found' }, 404)
      .json({ id: 'sni-id', name: 'a.example.com', certificate: { id: 'cert-1' }, tags: [MANAGED] })
      .json({ message: 'Not found' }, 404)
      .json({ id: 'v-id', prefix: 'my-vault', name: 'env', tags: [MANAGED] })
      .json({ message: 'Not found' }, 404)
      .json({ id: 'up-id', name: 'my-up', tags: [MANAGED] })
      .json({ data: [], next: null })
      .json({ id: 't-id', target: '10.0.0.1:8080', weight: 100, tags: [MANAGED] }, 201)
      .json({ message: 'Not found' }, 404)
      .json({
        id: 'svc-id',
        name: 'billing',
        protocol: 'https',
        host: 'billing.example.com',
        port: 443,
        path: '/v1',
        tags: [MANAGED],
      })
      .json({ message: 'Not found' }, 404)
      .json({
        id: 'rt-id',
        name: 'billing-route',
        service: { id: 'svc-id' },
        paths: ['/billing'],
        tags: [MANAGED],
      })
      .json({ message: 'Not found' }, 404)
      .json({ id: 'c-id', username: 'alice', tags: [MANAGED] })
      .json({ message: 'Not found' }, 404)
      .json({ data: [], next: null })
      .json({
        id: 'p-id',
        name: 'http-log',
        instance_name: 'billing-log',
        service: { id: 'svc-id' },
        config: { http_endpoint: 'https://logs.example.com' },
        tags: [MANAGED],
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply({
      certificates: [{ id: 'cert-1', cert: 'CERT', key: 'KEY' }],
      ca_certificates: [{ id: 'ca-1', cert: 'CA' }],
      snis: [{ name: 'a.example.com', certificate: { id: 'cert-1' } }],
      vaults: [{ prefix: 'my-vault', name: 'env' }],
      upstreams: [{ name: 'my-up' }],
      targets: [{ upstream: 'my-up', target: '10.0.0.1:8080', weight: 100 }],
      services: [{ name: 'billing', url: 'https://billing.example.com/v1' }],
      routes: [{ name: 'billing-route', service: { name: 'billing' }, paths: ['/billing'] }],
      consumers: [{ username: 'alice' }],
      plugins: [
        {
          name: 'http-log',
          instance_name: 'billing-log',
          service: { name: 'billing' },
          config: { http_endpoint: 'https://logs.example.com' },
        },
      ],
    });

    expect(result.dryRun).toBe(false);
    expect(result.summary).toEqual({ create: 10, update: 0, unchanged: 0, delete: 0 });
    expect(result.changes).toEqual([
      { type: 'certificates', key: 'cert-1', action: 'create' },
      { type: 'ca_certificates', key: 'ca-1', action: 'create' },
      { type: 'snis', key: 'a.example.com', action: 'create' },
      { type: 'vaults', key: 'my-vault', action: 'create' },
      { type: 'upstreams', key: 'my-up', action: 'create' },
      { type: 'targets', key: 'my-up/10.0.0.1:8080', action: 'create' },
      { type: 'services', key: 'billing', action: 'create' },
      { type: 'routes', key: 'billing-route', action: 'create' },
      { type: 'consumers', key: 'alice', action: 'create' },
      { type: 'plugins', key: 'billing-log', action: 'create' },
    ]);
    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /certificates/cert-1',
      'PUT /certificates/cert-1',
      'GET /ca_certificates/ca-1',
      'PUT /ca_certificates/ca-1',
      'GET /snis/a.example.com',
      'PUT /snis/a.example.com',
      'GET /vaults/my-vault',
      'PUT /vaults/my-vault',
      'GET /upstreams/my-up',
      'PUT /upstreams/my-up',
      'GET /upstreams/my-up/targets',
      'POST /upstreams/my-up/targets',
      'GET /services/billing',
      'PUT /services/billing',
      'GET /routes/billing-route',
      'PUT /routes/billing-route',
      'GET /consumers/alice',
      'PUT /consumers/alice',
      'GET /plugins/billing-log',
      'GET /services/svc-id/plugins',
      'PUT /plugins/billing-log',
    ]);
    expect(fake.requests[11]!.json).toEqual({
      target: '10.0.0.1:8080',
      weight: 100,
      tags: [MANAGED],
    });
    expect(fake.requests[13]!.json).toEqual({
      name: 'billing',
      protocol: 'https',
      host: 'billing.example.com',
      port: 443,
      path: '/v1',
      tags: [MANAGED],
    });
  });

  it('sends PATCH for differing fields only when existing entities differ', async () => {
    const fake = createFakeFetch()
      .json({
        id: 'svc-1',
        name: 'api',
        protocol: 'http',
        host: 'api.example.com',
        port: 80,
        path: null,
        tags: [MANAGED],
      })
      .json({
        id: 'rt-1',
        name: 'api-route',
        service: { id: 'svc-1' },
        paths: ['/old'],
        protocols: ['https', 'http'],
        tags: [MANAGED],
      })
      .json({
        id: 'rt-1',
        name: 'api-route',
        service: { id: 'svc-1' },
        paths: ['/new'],
        protocols: ['http', 'https'],
        tags: [MANAGED],
      })
      .json({
        id: 'p-1',
        name: 'http-log',
        instance_name: 'api-log',
        service: { id: 'svc-1' },
        route: { id: 'rt-1' },
        config: { http_endpoint: 'https://old.example.com', method: 'POST' },
        tags: [MANAGED],
      })
      .json({
        id: 'p-1',
        name: 'http-log',
        instance_name: 'api-log',
        service: { id: 'svc-1' },
        route: { id: 'rt-1' },
        config: { http_endpoint: 'https://new.example.com', method: 'POST' },
        tags: [MANAGED],
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const res = await runApply(
      kong,
      {
        services: [{ name: 'api', url: 'http://api.example.com' }],
        routes: [
          {
            name: 'api-route',
            service: { name: 'api' },
            paths: ['/new'],
            protocols: ['http', 'https'],
          },
        ],
        plugins: [
          {
            name: 'http-log',
            instance_name: 'api-log',
            service: { name: 'api' },
            route: { name: 'api-route' },
            config: { http_endpoint: 'https://new.example.com' },
          },
        ],
      },
      {},
      { routes: ['protocols', 'tags'], plugins: ['protocols', 'tags'], services: ['tags'] },
    );

    expect(res.summary).toEqual({ create: 0, update: 2, unchanged: 1, delete: 0 });
    expect(res.changes).toEqual([
      { type: 'services', key: 'api', action: 'unchanged' },
      { type: 'routes', key: 'api-route', action: 'update', fields: ['paths'] },
      { type: 'plugins', key: 'api-log', action: 'update', fields: ['config'] },
    ]);
    expect(fake.requests[2]!.method).toBe('PATCH');
    expect(fake.requests[2]!.json).toEqual({ paths: ['/new'] });
    expect(fake.requests[4]!.method).toBe('PATCH');
    expect(fake.requests[4]!.json).toEqual({
      config: { http_endpoint: 'https://new.example.com' },
    });
  });

  it('sends PATCH removing an extra stored element from a set field', async () => {
    const fake = createFakeFetch()
      .json({
        id: 'rt-1',
        name: 'api-route',
        methods: ['GET', 'POST'],
        tags: [MANAGED],
      })
      .json({
        id: 'rt-1',
        name: 'api-route',
        methods: ['GET'],
        tags: [MANAGED],
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const res = await kong.apply({
      routes: [{ name: 'api-route', methods: ['GET'] }],
    });

    expect(res).toEqual({
      changes: [{ type: 'routes', key: 'api-route', action: 'update', fields: ['methods'] }],
      summary: { create: 0, update: 1, unchanged: 0, delete: 0 },
      dryRun: false,
    });
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]!.method).toBe('PATCH');
    expect(fake.requests[1]!.url).toBe('http://localhost:8001/routes/api-route');
    expect(fake.requests[1]!.json).toEqual({ methods: ['GET'] });
  });

  it('makes zero write requests when existing entities match the desired config', async () => {
    const fake = createFakeFetch()
      .json({
        id: 'svc-1',
        name: 'api',
        protocol: 'http',
        host: 'api.example.com',
        port: 80,
        path: null,
        tags: [MANAGED],
      })
      .json({
        id: 'rt-1',
        name: 'api-route',
        service: { id: 'svc-1' },
        paths: ['/new'],
        protocols: ['https', 'http'],
        tags: [MANAGED],
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const res = await kong.apply({
      services: [{ name: 'api', url: 'http://api.example.com' }],
      routes: [
        {
          name: 'api-route',
          service: { name: 'api' },
          paths: ['/new'],
          protocols: ['http', 'https'],
        },
      ],
    });

    expect(res.summary).toEqual({ create: 0, update: 0, unchanged: 2, delete: 0 });
    expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('sends only GET requests during dryRun including prune and pending name references', async () => {
    const fake = createFakeFetch()
      .json({ message: 'Not found' }, 404)
      .json({ message: 'Not found' }, 404)
      .json({
        id: 'rt-1',
        name: 'r1',
        service: { id: 'old-svc-id' },
        paths: ['/a'],
        tags: [MANAGED],
      })
      .json({
        data: [{ id: 'old-p', instance_name: 'dropped-plugin', tags: [MANAGED] }],
        next: null,
      })
      .json({ data: [], next: null })
      .json({ data: [{ id: 'rt-1', name: 'r1', tags: [MANAGED] }], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply(
      {
        upstreams: [{ name: 'new-up' }],
        targets: [{ upstream: 'new-up', target: '10.0.0.1:8080' }],
        services: [{ name: 'new-svc', host: 'example.com' }],
        routes: [{ name: 'r1', service: { name: 'new-svc' }, paths: ['/a'] }],
      },
      { dryRun: true, prune: true },
    );

    expect(result.dryRun).toBe(true);
    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'new-up', action: 'create' },
      { type: 'targets', key: 'new-up/10.0.0.1:8080', action: 'create' },
      { type: 'services', key: 'new-svc', action: 'create' },
      { type: 'routes', key: 'r1', action: 'update', fields: ['service'] },
      { type: 'plugins', key: 'dropped-plugin', action: 'delete' },
    ]);
    expect(result.summary).toEqual({ create: 3, update: 1, unchanged: 0, delete: 1 });
    expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('resolves external entity references via find() when not in config', async () => {
    const fake = createFakeFetch()
      .json({
        id: 'p-1',
        name: 'key-auth',
        instance_name: 'ka-1',
        service: { id: 'ext-svc-id' },
        consumer: { id: 'ext-consumer-id' },
        tags: [MANAGED],
      })
      .json({ id: 'ext-svc-id', name: 'external-svc' })
      .json({ id: 'ext-consumer-id', username: 'external-user' });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply({
      plugins: [
        {
          name: 'key-auth',
          instance_name: 'ka-1',
          service: { name: 'external-svc' },
          consumer: { username: 'external-user' },
        },
      ],
    });

    expect(result.changes).toEqual([{ type: 'plugins', key: 'ka-1', action: 'unchanged' }]);
    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /plugins/ka-1',
      'GET /services/external-svc',
      'GET /consumers/external-user',
    ]);
  });

  it('prunes managed entities in reverse order using tags query and leaves other-tag entities untouched', async () => {
    const fake = createFakeFetch()
      .json({ id: 'up-1', name: 'u1', tags: [MANAGED] })
      .json({
        data: [
          { id: 'p-drop', instance_name: 'old-plug', tags: [MANAGED] },
          { id: 'p-other', instance_name: 'other-plug', tags: ['other-tag'] },
        ],
        next: null,
      })
      .empty(204)
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [{ id: 's-drop', name: 'old-svc', tags: [MANAGED] }], next: null })
      .empty(204)
      .json({
        data: [
          { id: 't-drop', target: '10.0.0.9:8080', tags: [MANAGED] },
          { id: 't-untagged', target: '10.0.0.8:8080', tags: null },
        ],
        next: null,
      })
      .empty(204)
      .json({ data: [{ id: 'up-1', name: 'u1', tags: [MANAGED] }], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply({ upstreams: [{ name: 'u1' }] }, { prune: true });

    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'u1', action: 'unchanged' },
      { type: 'plugins', key: 'old-plug', action: 'delete' },
      { type: 'services', key: 'old-svc', action: 'delete' },
      { type: 'targets', key: 'u1/10.0.0.9:8080', action: 'delete' },
    ]);
    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 1, delete: 3 });

    const pruneListGets = fake.requests.slice(1).filter((r) => r.method === 'GET');
    expect(pruneListGets).toHaveLength(10);
    for (const req of pruneListGets) {
      expect(new URL(req.url).searchParams.get('tags')).toBe(MANAGED);
    }

    expect(
      fake.requests.filter((r) => r.method === 'DELETE').map((r) => new URL(r.url).pathname),
    ).toEqual(['/plugins/p-drop', '/services/s-drop', '/upstreams/u1/targets/t-drop']);
  });

  it('uses custom ApplyOptions.tag for creating, diffing, and querying prune lists', async () => {
    const customTag = 'team:payments';
    const fake = createFakeFetch()
      // 1. upstream u1 exists with default MANAGED tag -> PATCH adding customTag
      .json({ id: 'up-1', name: 'u1', tags: [MANAGED] })
      .json({ id: 'up-1', name: 'u1', tags: [MANAGED, customTag] })
      // 2. service s1 not found -> PUT with customTag
      .json({ message: 'Not found' }, 404)
      .json({ id: 'svc-1', name: 's1', host: 'example.com', tags: [customTag] })
      // 3. prune list requests (10 types; plugins & targets return items)
      .json({
        data: [
          { id: 'p-custom', instance_name: 'custom-old', tags: [customTag] },
          { id: 'p-default', instance_name: 'default-managed', tags: [MANAGED] },
        ],
        next: null,
      })
      .empty(204)
      .json({ data: [], next: null }) // consumers
      .json({ data: [], next: null }) // routes
      .json({ data: [{ id: 'svc-1', name: 's1', tags: [customTag] }], next: null }) // services
      .json({
        data: [{ id: 't-custom', target: '10.0.0.9:8080', tags: [customTag] }],
        next: null,
      }) // targets
      .empty(204)
      .json({ data: [{ id: 'up-1', name: 'u1', tags: [MANAGED, customTag] }], next: null }) // upstreams
      .json({ data: [], next: null }) // vaults
      .json({ data: [], next: null }) // snis
      .json({ data: [], next: null }) // ca_certificates
      .json({ data: [], next: null }); // certificates

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply(
      {
        upstreams: [{ name: 'u1' }],
        services: [{ name: 's1', host: 'example.com' }],
      },
      { prune: true, tag: customTag },
    );

    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'u1', action: 'update', fields: ['tags'] },
      { type: 'services', key: 's1', action: 'create' },
      { type: 'plugins', key: 'custom-old', action: 'delete' },
      { type: 'targets', key: 'u1/10.0.0.9:8080', action: 'delete' },
    ]);
    expect(fake.requests[1]?.json).toEqual({
      tags: [MANAGED, customTag],
    });
    expect(fake.requests[3]?.json).toEqual({
      name: 's1',
      host: 'example.com',
      tags: [customTag],
    });

    const pruneListGets = fake.requests.filter(
      (r) => r.method === 'GET' && new URL(r.url).searchParams.has('tags'),
    );
    expect(pruneListGets).toHaveLength(10);
    for (const req of pruneListGets) {
      expect(new URL(req.url).searchParams.get('tags')).toBe(customTag);
    }
    expect(
      fake.requests.filter((r) => r.method === 'DELETE').map((r) => new URL(r.url).pathname),
    ).toEqual(['/plugins/p-custom', '/upstreams/u1/targets/t-custom']);
  });

  it('sends PATCH with changed fields when updating an existing target', async () => {
    const fake = createFakeFetch()
      .json({
        data: [
          { id: 't1', target: '10.0.0.1:8080', weight: 50, tags: [MANAGED] },
          { id: 't2', target: '10.0.0.2:8080', weight: 100, tags: [MANAGED] },
        ],
        next: null,
      })
      .json({ id: 't1', target: '10.0.0.1:8080', weight: 80, tags: [MANAGED] });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const res = await kong.apply({
      targets: [
        { upstream: 'existing-up', target: '10.0.0.1:8080', weight: 80 },
        { upstream: 'existing-up', target: '10.0.0.2:8080', weight: 100 },
      ],
    });

    expect(res.changes).toEqual([
      { type: 'targets', key: 'existing-up/10.0.0.1:8080', action: 'update', fields: ['weight'] },
      { type: 'targets', key: 'existing-up/10.0.0.2:8080', action: 'unchanged' },
    ]);
    expect(fake.requests[1]).toMatchObject({
      method: 'PATCH',
      url: 'http://localhost:8001/upstreams/existing-up/targets/t1',
    });
    expect(fake.requests[1]?.json).toEqual({ weight: 80 });
  });

  it('treats unresolved missing external refs as changed and matches direct { id } refs', async () => {
    const fake = createFakeFetch()
      .json({ id: 'r1', name: 'r1', service: { id: 'id-1' }, tags: [MANAGED] })
      .json({ message: 'Not found' }, 404)
      .json({ id: 'r1', name: 'r1', service: { id: 'id-2' }, tags: [MANAGED] })
      .json({
        id: 'p1',
        name: 'http-log',
        instance_name: 'p1',
        service: { id: 'svc-id-direct' },
        route: null,
        config: { http_endpoint: 'https://logs.example.com' },
        tags: [MANAGED],
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const res = await runApply(
      kong,
      {
        routes: [{ name: 'r1', service: { name: 'missing-svc' } }],
        plugins: [
          {
            name: 'http-log',
            instance_name: 'p1',
            service: { id: 'svc-id-direct' },
            route: null,
            config: { http_endpoint: 'https://logs.example.com' },
          },
        ],
      },
      {},
      { 'plugin:http-log': ['config.headers.*'], plugins: ['protocols', 'tags'] },
    );

    expect(res.changes).toEqual([
      { type: 'routes', key: 'r1', action: 'update', fields: ['service'] },
      { type: 'plugins', key: 'p1', action: 'unchanged' },
    ]);
    expect(fake.requests[2]).toMatchObject({
      method: 'PATCH',
      url: 'http://localhost:8001/routes/r1',
      json: { service: { name: 'missing-svc' } },
    });
  });

  it('ignores 404 upstream errors during dryRun target apply and prune', async () => {
    const fake = createFakeFetch()
      .json({ message: 'Not found' }, 404)
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ message: 'Not found' }, 404)
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const dryRes = await kong.apply(
      { targets: [{ upstream: 'ghost-up', target: '10.0.0.1:8080' }] },
      { dryRun: true, prune: true },
    );

    expect(dryRes.changes).toEqual([
      { type: 'targets', key: 'ghost-up/10.0.0.1:8080', action: 'create' },
    ]);
    expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  it('uses generated SET_FIELDS for plugin config sets by default', async () => {
    const fake = createFakeFetch().json({
      id: 'jwt-1',
      name: 'jwt',
      instance_name: 'jwt-api',
      config: {
        claims_to_verify: ['nbf', 'exp'],
        header_names: ['X-Jwt', 'Authorization'],
      },
      tags: [MANAGED],
    });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply({
      plugins: [
        {
          name: 'jwt',
          instance_name: 'jwt-api',
          config: {
            claims_to_verify: ['exp', 'nbf'],
            header_names: ['Authorization', 'X-Jwt'],
          },
        },
      ],
    });

    expect(result.changes).toEqual([{ type: 'plugins', key: 'jwt-api', action: 'unchanged' }]);
    expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  describe('plugin adoption', () => {
    it('adopts an existing unnamed route-scoped plugin while skipping consumer-scoped matches', async () => {
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({ id: 'rt-1', name: 'my-route' })
        .json({
          data: [
            {
              id: 'p-route-other-consumer',
              name: 'correlation-id',
              instance_name: null,
              route: { id: 'rt-1' },
              service: null,
              consumer: { id: 'c-other' },
              config: { header_name: 'X-Req' },
              tags: null,
            },
            {
              id: 'p-route-exact',
              name: 'correlation-id',
              instance_name: null,
              route: { id: 'rt-1' },
              service: null,
              consumer: null,
              config: { header_name: 'X-Req', echo_downstream: true },
              tags: ['existing-tag'],
            },
          ],
          next: null,
        })
        .json({
          id: 'p-route-exact',
          name: 'correlation-id',
          instance_name: 'route-corr',
          route: { id: 'rt-1' },
          config: { header_name: 'X-Req', echo_downstream: true },
          tags: ['existing-tag', MANAGED],
        });

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const result = await kong.apply({
        plugins: [
          {
            name: 'correlation-id',
            instance_name: 'route-corr',
            route: { name: 'my-route' },
            config: { header_name: 'X-Req' },
          },
        ],
      });

      expect(result.changes).toEqual([
        { type: 'plugins', key: 'route-corr', action: 'update', fields: ['instance_name', 'tags'] },
      ]);
      expect(fake.requests[3]).toMatchObject({
        method: 'PATCH',
        url: 'http://localhost:8001/plugins/p-route-exact',
        json: { instance_name: 'route-corr', tags: ['existing-tag', MANAGED] },
      });
    });

    it('adopts an existing unnamed service-scoped plugin', async () => {
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({ id: 'svc-1', name: 'my-svc' })
        .json({
          data: [
            {
              id: 'p-svc-exact',
              name: 'cors',
              instance_name: null,
              service: { id: 'svc-1' },
              route: null,
              consumer: null,
              config: { credentials: false },
              tags: null,
            },
          ],
          next: null,
        })
        .json({
          id: 'p-svc-exact',
          name: 'cors',
          instance_name: 'svc-cors',
          service: { id: 'svc-1' },
          config: { credentials: true },
          tags: [MANAGED],
        });

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const result = await kong.apply({
        plugins: [
          {
            name: 'cors',
            instance_name: 'svc-cors',
            service: { name: 'my-svc' },
            config: { credentials: true },
          },
        ],
      });

      expect(result.changes).toEqual([
        {
          type: 'plugins',
          key: 'svc-cors',
          action: 'update',
          fields: ['instance_name', 'config', 'tags'],
        },
      ]);
      expect(fake.requests[3]).toMatchObject({
        method: 'PATCH',
        url: 'http://localhost:8001/plugins/p-svc-exact',
        json: { instance_name: 'svc-cors', config: { credentials: true }, tags: [MANAGED] },
      });
    });

    it('adopts an existing unnamed consumer-scoped plugin', async () => {
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({ id: 'c-1', username: 'alice' })
        .json({
          data: [
            {
              id: 'p-consumer-exact',
              name: 'rate-limiting',
              instance_name: null,
              service: null,
              route: null,
              consumer: { id: 'c-1' },
              config: { minute: 60 },
              tags: [MANAGED],
            },
          ],
          next: null,
        })
        .json({
          id: 'p-consumer-exact',
          name: 'rate-limiting',
          instance_name: 'alice-rl',
          consumer: { id: 'c-1' },
          config: { minute: 60 },
          tags: [MANAGED],
        });

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const result = await kong.apply({
        plugins: [
          {
            name: 'rate-limiting',
            instance_name: 'alice-rl',
            consumer: { username: 'alice' },
            config: { minute: 60 },
          },
        ],
      });

      expect(result.changes).toEqual([
        { type: 'plugins', key: 'alice-rl', action: 'update', fields: ['instance_name'] },
      ]);
      expect(fake.requests[3]).toMatchObject({
        method: 'PATCH',
        url: 'http://localhost:8001/plugins/p-consumer-exact',
        json: { instance_name: 'alice-rl' },
      });
    });

    it('adopts an existing unnamed global plugin across pages while skipping scoped plugins', async () => {
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({
          data: [
            {
              id: 'p-scoped-not-global',
              name: 'prometheus',
              instance_name: null,
              service: { id: 'svc-1' },
              route: null,
              consumer: null,
              config: {},
              tags: null,
            },
          ],
          offset: 'page-2',
        })
        .json({
          data: [
            {
              id: 'p-global-exact',
              name: 'prometheus',
              instance_name: null,
              service: null,
              route: null,
              consumer: null,
              config: { per_consumer: false },
              tags: null,
            },
          ],
          next: null,
        })
        .json({
          id: 'p-global-exact',
          name: 'prometheus',
          instance_name: 'global-prom',
          config: { per_consumer: false },
          tags: [MANAGED],
        });

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const result = await kong.apply({
        plugins: [
          {
            name: 'prometheus',
            instance_name: 'global-prom',
            config: { per_consumer: false },
          },
        ],
      });

      expect(result.changes).toEqual([
        {
          type: 'plugins',
          key: 'global-prom',
          action: 'update',
          fields: ['instance_name', 'tags'],
        },
      ]);
      expect(fake.requests[3]).toMatchObject({
        method: 'PATCH',
        url: 'http://localhost:8001/plugins/p-global-exact',
        json: { instance_name: 'global-prom', tags: [MANAGED] },
      });
    });

    it('plans creates and adoption updates without writes during dryRun', async () => {
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({ message: 'Not found' }, 404)
        .json({ message: 'Not found' }, 404)
        .json({ message: 'Not found' }, 404)
        .json({ message: 'Not found' }, 404)
        .json({
          data: [
            {
              id: 'p-dry-adopt',
              name: 'correlation-id',
              instance_name: null,
              service: null,
              route: null,
              consumer: null,
              config: { header_name: 'X-Dry' },
              tags: null,
            },
          ],
          next: null,
        });

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const dryRes = await kong.apply(
        {
          services: [{ name: 'brand-new-svc', host: 'example.com' }],
          plugins: [
            {
              name: 'cors',
              instance_name: 'new-svc-cors',
              service: { name: 'brand-new-svc' },
            },
            {
              name: 'cors',
              instance_name: 'ghost-route-cors',
              route: { id: '00000000-0000-4000-8000-000000000000' },
            },
            {
              name: 'correlation-id',
              instance_name: 'dry-global-corr',
              config: { header_name: 'X-Dry' },
            },
          ],
        },
        { dryRun: true },
      );

      expect(dryRes.changes).toEqual([
        { type: 'services', key: 'brand-new-svc', action: 'create' },
        { type: 'plugins', key: 'new-svc-cors', action: 'create' },
        { type: 'plugins', key: 'ghost-route-cors', action: 'create' },
        {
          type: 'plugins',
          key: 'dry-global-corr',
          action: 'update',
          fields: ['instance_name', 'tags'],
        },
      ]);
      expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
    });
  });

  describe('dryRun+prune adoption consistency', () => {
    function buildRenameAndAdoptConfig(): ApplyConfig<['correlation-id', 'cors']> {
      return {
        services: [{ name: 'svc-1', host: 'example.com' }],
        plugins: [
          {
            name: 'correlation-id',
            instance_name: 'new-corr',
            service: { name: 'svc-1' },
            config: { header_name: 'X-Req' },
          },
          {
            name: 'cors',
            instance_name: 'adopted-cors',
            config: { credentials: true },
          },
        ],
      };
    }

    function queueSharedReads(fake: ReturnType<typeof createFakeFetch>, afterPatch: boolean): void {
      fake
        .json({ id: 'svc-1', name: 'svc-1', host: 'example.com', tags: [MANAGED] })
        .json({ message: 'Not found' }, 404)
        .json({
          data: [
            {
              id: 'p-renamed',
              name: 'correlation-id',
              instance_name: 'old-corr',
              service: { id: 'svc-1' },
              route: null,
              consumer: null,
              config: { header_name: 'X-Req' },
              tags: [MANAGED],
            },
          ],
          next: null,
        });
      if (afterPatch) {
        fake.json({
          id: 'p-renamed',
          name: 'correlation-id',
          instance_name: 'new-corr',
          service: { id: 'svc-1' },
          config: { header_name: 'X-Req' },
          tags: [MANAGED],
        });
      }
      fake.json({ message: 'Not found' }, 404).json({
        data: [
          {
            id: 'p-unnamed-tagged',
            name: 'cors',
            instance_name: null,
            service: null,
            route: null,
            consumer: null,
            config: { credentials: true },
            tags: [MANAGED],
          },
        ],
        next: null,
      });
      if (afterPatch) {
        fake.json({
          id: 'p-unnamed-tagged',
          name: 'cors',
          instance_name: 'adopted-cors',
          config: { credentials: true },
          tags: [MANAGED],
        });
      }
      fake.json({
        data: [
          {
            id: 'p-renamed',
            name: 'correlation-id',
            instance_name: afterPatch ? 'new-corr' : 'old-corr',
            service: { id: 'svc-1' },
            route: null,
            consumer: null,
            config: { header_name: 'X-Req' },
            tags: [MANAGED],
          },
          {
            id: 'p-unnamed-tagged',
            name: 'cors',
            instance_name: afterPatch ? 'adopted-cors' : null,
            service: null,
            route: null,
            consumer: null,
            config: { credentials: true },
            tags: [MANAGED],
          },
          { id: 'p-dropped', name: 'rate-limiting', instance_name: 'dropped-rl', tags: [MANAGED] },
        ],
        next: null,
      });
      if (afterPatch) {
        fake.empty(204);
      }
      for (let i = 0; i < 8; i += 1) {
        fake.json({ data: [], next: null });
      }
    }

    const expectedChanges: ApplyChange[] = [
      { type: 'services', key: 'svc-1', action: 'unchanged' },
      { type: 'plugins', key: 'new-corr', action: 'update', fields: ['instance_name'] },
      { type: 'plugins', key: 'adopted-cors', action: 'update', fields: ['instance_name'] },
      { type: 'plugins', key: 'dropped-rl', action: 'delete' },
    ];

    it('excludes renamed and adopted plugins from dryRun+prune planned deletes', async () => {
      const fake = createFakeFetch();
      queueSharedReads(fake, false);

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const dryRes = await kong.apply(buildRenameAndAdoptConfig(), { dryRun: true, prune: true });

      expect(dryRes.dryRun).toBe(true);
      expect(dryRes.summary).toEqual({ create: 0, update: 2, unchanged: 1, delete: 1 });
      expect(dryRes.changes).toEqual(expectedChanges);
      expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
    });

    it('produces the exact same deletes in a real prune run when renaming or adopting plugins', async () => {
      const fake = createFakeFetch();
      queueSharedReads(fake, true);

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const realRes = await kong.apply(buildRenameAndAdoptConfig(), { prune: true });

      expect(realRes.dryRun).toBe(false);
      expect(realRes.summary).toEqual({ create: 0, update: 2, unchanged: 1, delete: 1 });
      expect(realRes.changes).toEqual(expectedChanges);
      expect(
        fake.requests.filter((r) => r.method === 'DELETE').map((r) => new URL(r.url).pathname),
      ).toEqual(['/plugins/p-dropped']);
    });
  });

  it('normalizes declared target addresses during matching, diffing, and pruning', async () => {
    const storedTargets = [
      { id: 't1', target: '10.0.0.5:8000', weight: 100, tags: [MANAGED] },
      { id: 't2', target: 'Example.COM:8000', weight: 100, tags: [MANAGED] },
      {
        id: 't3',
        target: '[0000:0000:0000:0000:0000:0000:0000:0001]:8000',
        weight: 100,
        tags: [MANAGED],
      },
      {
        id: 't4',
        target: '[2001:0db8:0000:0000:0000:0000:0000:0001]:81',
        weight: 50,
        tags: [MANAGED],
      },
      { id: 't-extra', target: '10.0.0.9:8000', weight: 100, tags: [MANAGED] },
    ];
    const fake = createFakeFetch()
      .json({ id: 'up-1', name: 'u1', tags: [MANAGED] })
      .json({ data: storedTargets, next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: storedTargets, next: null })
      .empty(204)
      .json({ data: [{ id: 'up-1', name: 'u1', tags: [MANAGED] }], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null })
      .json({ data: [], next: null });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply(
      {
        upstreams: [{ name: 'u1' }],
        targets: [
          { upstream: 'u1', target: '10.0.0.5', weight: 100 },
          { upstream: 'u1', target: 'Example.COM', weight: 100 },
          { upstream: 'u1', target: '::1', weight: 100 },
          { upstream: 'u1', target: '[2001:DB8::1]:81', weight: 50 },
        ],
      },
      { prune: true },
    );

    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 5, delete: 1 });
    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'u1', action: 'unchanged' },
      { type: 'targets', key: 'u1/10.0.0.5', action: 'unchanged' },
      { type: 'targets', key: 'u1/Example.COM', action: 'unchanged' },
      { type: 'targets', key: 'u1/::1', action: 'unchanged' },
      { type: 'targets', key: 'u1/[2001:DB8::1]:81', action: 'unchanged' },
      { type: 'targets', key: 'u1/10.0.0.9:8000', action: 'delete' },
    ]);
    expect(fake.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    expect(new URL(fake.requests.find((r) => r.method === 'DELETE')!.url).pathname).toBe(
      '/upstreams/u1/targets/t-extra',
    );
  });

  it('uses generated MAP_FIELDS by default and sends PATCH when a map key is removed', async () => {
    const fake = createFakeFetch()
      .json({
        id: 'p-log',
        name: 'http-log',
        instance_name: 'hl-1',
        config: {
          http_endpoint: 'https://logs.example.com',
          headers: { 'x-keep': '1', 'x-remove': '2' },
        },
        tags: [MANAGED],
      })
      .json({
        id: 'p-log',
        name: 'http-log',
        instance_name: 'hl-1',
        config: {
          http_endpoint: 'https://logs.example.com',
          headers: { 'x-keep': '1' },
        },
        tags: [MANAGED],
      });

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply({
      plugins: [
        {
          name: 'http-log',
          instance_name: 'hl-1',
          config: {
            http_endpoint: 'https://logs.example.com',
            headers: { 'x-keep': '1' },
          },
        },
      ],
    });

    expect(result.changes).toEqual([
      { type: 'plugins', key: 'hl-1', action: 'update', fields: ['config'] },
    ]);
    expect(fake.requests[1]!.method).toBe('PATCH');
    expect(fake.requests[1]!.json).toEqual({
      config: { http_endpoint: 'https://logs.example.com', headers: { 'x-keep': '1' } },
    });
  });

  it('passes unsplittable service url untouched so Kong answers with its own error', async () => {
    const fake = createFakeFetch()
      .json({ message: 'Not found' }, 404)
      .json(
        {
          message: 'schema violation (host: required field missing)',
          name: 'schema violation',
          code: 2,
          fields: { host: 'required field missing' },
        },
        400,
      );

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const err = await captureApplyError(
      kong.apply({ services: [{ name: 'bad-url', url: 'example.com/x' }] }),
    );
    expect(err.failed).toEqual({ type: 'services', key: 'bad-url', action: 'create' });
    expect(err.cause).toBeInstanceOf(KongHttpError);
    expect(fake.requests[1]!.json).toEqual({
      name: 'bad-url',
      url: 'example.com/x',
      tags: [MANAGED],
    });
  });

  it('applies partly declared set records idempotently regardless of order', async () => {
    const storedRoute = {
      id: 'rt-src',
      name: 'tcp-route',
      protocols: ['tcp'],
      sources: [
        { ip: '10.0.0.1', port: 8080 },
        { ip: '10.0.0.1', port: null },
      ],
      tags: [MANAGED],
    };

    const fake = createFakeFetch().json(storedRoute).json(storedRoute);
    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

    const first = await kong.apply({
      routes: [
        {
          name: 'tcp-route',
          protocols: ['tcp'],
          sources: [{ ip: '10.0.0.1', port: 8080 }, { ip: '10.0.0.1' }],
        },
      ],
    });
    const second = await kong.apply({
      routes: [
        {
          name: 'tcp-route',
          protocols: ['tcp'],
          sources: [{ ip: '10.0.0.1' }, { ip: '10.0.0.1', port: 8080 }],
        },
      ],
    });

    expect(first.changes).toEqual([{ type: 'routes', key: 'tcp-route', action: 'unchanged' }]);
    expect(second.changes).toEqual([{ type: 'routes', key: 'tcp-route', action: 'unchanged' }]);
    expect(fake.requests.every((r) => r.method === 'GET')).toBe(true);
  });

  describe('KongApplyError failure reporting', () => {
    it('throws KongApplyError with partial result and redacted secrets on create failure', async () => {
      const headerSecret = 'apply-hdr-secret-xyz';
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({ id: 's1', name: 'svc-1', host: 'example.com', tags: [MANAGED] })
        .json({ message: 'Not found' }, 404)
        .json(
          {
            message: 'schema violation (port: value should be between 0 and 65535)',
            name: 'schema violation',
            code: 2,
            fields: { port: 'value should be between 0 and 65535' },
          },
          400,
          { statusText: 'Bad Request' },
        );

      const kong = new Kong({
        adminUrl: 'http://localhost:8001',
        headers: { Authorization: `Bearer ${headerSecret}` },
        fetch: fake.fetch,
      });

      const err = await captureApplyError(
        kong.apply({
          services: [
            { name: 'svc-1', host: 'example.com' },
            { name: 'svc-2', host: 'example.com', port: 99_999 },
          ],
        }),
      );

      expect(err.name).toBe('KongApplyError');
      expect(err.failed).toEqual({ type: 'services', key: 'svc-2', action: 'create' });
      expect(err.result).toEqual({
        changes: [{ type: 'services', key: 'svc-1', action: 'create' }],
        summary: { create: 1, update: 0, unchanged: 0, delete: 0 },
        dryRun: false,
      });
      expect(err.cause).toBeInstanceOf(KongHttpError);
      expect(JSON.stringify(err)).not.toContain(headerSecret);
      expect(inspect(err, { depth: null, showHidden: true })).not.toContain(headerSecret);
    });

    it('throws KongApplyError with action update and partial result when PATCH fails', async () => {
      const fake = createFakeFetch()
        .json({ id: 's1', name: 'svc-1', host: 'example.com', tags: [MANAGED] })
        .json({ id: 'r1', name: 'route-1', paths: ['/old'], tags: [MANAGED] })
        .json({ name: 'schema violation', message: 'invalid paths' }, 400, {
          statusText: 'Bad Request',
        });

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const err = await captureApplyError(
        kong.apply({
          services: [{ name: 'svc-1', host: 'example.com' }],
          routes: [{ name: 'route-1', paths: ['/invalid'] }],
        }),
      );

      expect(err.failed).toEqual({ type: 'routes', key: 'route-1', action: 'update' });
      expect(err.message).toMatch(/^Failed to update routes "route-1": /);
      expect(err.result).toEqual({
        changes: [{ type: 'services', key: 'svc-1', action: 'unchanged' }],
        summary: { create: 0, update: 0, unchanged: 1, delete: 0 },
        dryRun: false,
      });
      expect(err.cause).toBeInstanceOf(KongHttpError);
    });

    it('throws KongApplyError with action delete and partial result when prune DELETE fails', async () => {
      const fake = createFakeFetch()
        .json({ id: 's-keep', name: 'keep-svc', host: 'example.com', tags: [MANAGED] })
        .json({ data: [], next: null }) // prune plugins
        .json({ data: [], next: null }) // prune consumers
        .json({ data: [], next: null }) // prune routes
        .json({
          data: [
            { id: 's-keep', name: 'keep-svc', tags: [MANAGED] },
            { id: 's-ref', name: 'referenced-svc', tags: [MANAGED] },
          ],
          next: null,
        })
        .json(
          {
            name: 'foreign key violation',
            message: "an existing 'routes' entity references this 'services' entity",
          },
          400,
          { statusText: 'Bad Request' },
        );

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const err = await captureApplyError(
        kong.apply({ services: [{ name: 'keep-svc', host: 'example.com' }] }, { prune: true }),
      );

      expect(err.failed).toEqual({ type: 'services', key: 'referenced-svc', action: 'delete' });
      expect(err.message).toMatch(/^Failed to delete services "referenced-svc": /);
      expect(err.result).toEqual({
        changes: [{ type: 'services', key: 'keep-svc', action: 'unchanged' }],
        summary: { create: 0, update: 0, unchanged: 1, delete: 0 },
        dryRun: false,
      });
      expect(err.cause).toBeInstanceOf(KongHttpError);
    });

    it('reports action read when initial entity find() fails', async () => {
      const fake = createFakeFetch().json({ message: 'Upstream failure' }, 500, {
        statusText: 'Internal Server Error',
      });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(
        kong.apply({ services: [{ name: 'billing', host: 'example.com' }] }),
      );
      expect(err.failed).toEqual({ type: 'services', key: 'billing', action: 'read' });
      expect(err.message).toMatch(/^Failed to read services "billing": /);
    });

    it('reports action read when reference lookup fails on an existing entity', async () => {
      const fake = createFakeFetch()
        .json({ id: 'rt-1', name: 'r1', service: { id: 'svc-1' }, tags: [MANAGED] })
        .json({ message: 'Upstream failure' }, 500, { statusText: 'Internal Server Error' });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(
        kong.apply({ routes: [{ name: 'r1', service: { name: 'billing' } }] }),
      );
      expect(err.failed).toEqual({ type: 'routes', key: 'r1', action: 'read' });
    });

    it('reports action read when plugin adoption scope lookup fails with non-404', async () => {
      const fake = createFakeFetch()
        .json({ message: 'Not found' }, 404)
        .json({ message: 'Internal server error' }, 500, { statusText: 'Internal Server Error' });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(
        kong.apply({
          plugins: [{ name: 'correlation-id', instance_name: 'boom-corr' }],
        }),
      );
      expect(err.failed).toEqual({ type: 'plugins', key: 'boom-corr', action: 'read' });
      expect(err.cause).toBeInstanceOf(KongHttpError);
    });

    it('reports action read with partial result when adoption reference lookup fails with non-404', async () => {
      const fake = createFakeFetch()
        .json({ id: 's-keep', name: 'keep-svc', host: 'example.com', tags: [MANAGED] })
        .json({ message: 'Not found' }, 404)
        .json({ message: 'Upstream failure' }, 500, { statusText: 'Internal Server Error' });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(
        kong.apply({
          services: [{ name: 'keep-svc', host: 'example.com' }],
          plugins: [
            {
              name: 'cors',
              instance_name: 'cors-on-billing',
              service: { name: 'billing-svc' },
              config: {},
            },
          ],
        }),
      );

      expect(err.failed).toEqual({ type: 'plugins', key: 'cors-on-billing', action: 'read' });
      expect(err.message).toMatch(/^Failed to read plugins "cors-on-billing": /);
      expect(err.result).toEqual({
        changes: [{ type: 'services', key: 'keep-svc', action: 'unchanged' }],
        summary: { create: 0, update: 0, unchanged: 1, delete: 0 },
        dryRun: false,
      });
      expect(err.cause).toBeInstanceOf(KongHttpError);
    });

    it('reports action read when target list read fails during dryRun apply', async () => {
      const fake = createFakeFetch().json({ message: 'Upstream failure' }, 500, {
        statusText: 'Internal Server Error',
      });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(
        kong.apply({ targets: [{ upstream: 'up-1', target: '10.0.0.1:8080' }] }, { dryRun: true }),
      );
      expect(err.failed).toEqual({
        type: 'targets',
        key: 'up-1/10.0.0.1:8080',
        action: 'read',
      });
    });

    it('reports action read when standard resource prune list fails', async () => {
      const fake = createFakeFetch()
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ message: 'Upstream failure' }, 500, { statusText: 'Internal Server Error' });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(kong.apply({}, { prune: true }));
      expect(err.failed).toEqual({ type: 'services', key: '*', action: 'read' });
      expect(err.message).toMatch(/^Failed to read services "\*": /);
      expect(err.cause).toBeInstanceOf(KongHttpError);
    });

    it('reports action read when target prune list fails', async () => {
      const fake = createFakeFetch()
        .json({ id: 'up-1', name: 'up-1', tags: [MANAGED] })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ message: 'Upstream failure' }, 500, { statusText: 'Internal Server Error' });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const err = await captureApplyError(
        kong.apply({ upstreams: [{ name: 'up-1' }] }, { prune: true }),
      );
      expect(err.failed).toEqual({ type: 'targets', key: 'up-1/*', action: 'read' });
      expect(err.message).toMatch(/^Failed to read targets "up-1\/\*": /);
      expect(err.cause).toBeInstanceOf(KongHttpError);
    });
  });

  describe('ApplyOptions.signal cancellation', () => {
    it('rejects pre-aborted ApplyOptions.signal with KongApplyError before sending any request', async () => {
      const preAborted = new AbortController();
      const preReason = new Error('pre-aborted');
      preAborted.abort(preReason);

      const fake = createFakeFetch();
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      const preErr = await captureApplyError(
        kong.apply(
          { services: [{ name: 's1', host: 'example.com' }] },
          { signal: preAborted.signal },
        ),
      );
      expect(preErr.failed).toEqual({ type: 'services', key: 's1', action: 'read' });
      expect(preErr.cause).toBe(preReason);
      expect(preErr.result.changes).toEqual([]);
      expect(fake.requests).toHaveLength(0);
    });

    it('aborts an in-flight apply request when ApplyOptions.signal aborts during fetch', async () => {
      const controller = new AbortController();
      const reason = new Error('in-flight cancel');
      const fake = createFakeFetch().json({
        id: 'cert-1',
        cert: 'CERT',
        key: 'KEY',
        tags: [MANAGED],
      });
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });

      const pending = captureApplyError(
        kong.apply(
          { certificates: [{ id: 'cert-1', cert: 'CERT', key: 'KEY' }] },
          { signal: controller.signal },
        ),
      );
      controller.abort(reason);

      const err = await pending;
      expect(err.failed).toEqual({ type: 'certificates', key: 'cert-1', action: 'read' });
      expect(err.cause).toBe(reason);
      expect(err.result.changes).toEqual([]);
      expect(fake.requests).toHaveLength(1);
    });

    it('stops apply mid-run when ApplyOptions.signal aborts and preserves completed changes', async () => {
      const midController = new AbortController();
      const midReason = new Error('mid-run cancel');
      const fake = createFakeFetch()
        .json({ id: 's1', name: 's1', host: 'example.com', tags: [MANAGED] })
        .handler(() => {
          midController.abort(midReason);
          return new Response(
            JSON.stringify({ id: 's2', name: 's2', host: 'example.com', tags: [MANAGED] }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          );
        });

      const kong = new Kong({
        adminUrl: 'http://localhost:8001',
        timeoutMs: 0,
        fetch: fake.fetch,
      });
      const midErr = await captureApplyError(
        kong.apply(
          {
            services: [
              { name: 's1', host: 'example.com' },
              { name: 's2', host: 'example.com' },
              { name: 's3', host: 'example.com' },
            ],
          },
          { signal: midController.signal },
        ),
      );

      expect(midErr.failed).toEqual({ type: 'services', key: 's3', action: 'read' });
      expect(midErr.cause).toBe(midReason);
      expect(midErr.result.changes).toEqual([
        { type: 'services', key: 's1', action: 'unchanged' },
        { type: 'services', key: 's2', action: 'unchanged' },
      ]);
      expect(fake.requests).toHaveLength(2);
      expect(fake.requests.every((req) => req.signal !== undefined)).toBe(true);
    });

    it('forwards ApplyOptions.signal to target, ref lookup, plugin adoption, and prune requests', async () => {
      const controller = new AbortController();
      const fake = createFakeFetch()
        .json({ id: 'up-1', name: 'u1', tags: [MANAGED] })
        .json({ data: [], next: null })
        .json({ id: 't-1', target: '10.0.0.1:8080', weight: 100, tags: [MANAGED] }, 201)
        .json({ message: 'Not found' }, 404)
        .json({ id: 'ext-svc', name: 'ext-svc' })
        .json({ data: [], next: null })
        .json({ id: 'p-1', name: 'cors', instance_name: 'c1', tags: [MANAGED] })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [{ id: 'up-1', name: 'u1', tags: [MANAGED] }], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null })
        .json({ data: [], next: null });

      const kong = new Kong({
        adminUrl: 'http://localhost:8001',
        timeoutMs: 0,
        fetch: fake.fetch,
      });
      await kong.apply(
        {
          upstreams: [{ name: 'u1' }],
          targets: [{ upstream: 'u1', target: '10.0.0.1:8080', weight: 100 }],
          plugins: [{ name: 'cors', instance_name: 'c1', service: { name: 'ext-svc' } }],
        },
        { prune: true, signal: controller.signal },
      );

      expect(fake.requests).toHaveLength(17);
      expect(fake.requests.every((req) => req.signal !== undefined)).toBe(true);
    });
  });

  describe('type constraints (enforced by tsc)', () => {
    it('enforces typed plugin configs on inline apply() calls and accepts ApplyConfig variables', () => {
      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: createFakeFetch().fetch });

      const typeChecks = () => {
        expectTypeOf(
          kong.apply({
            plugins: [
              {
                name: 'http-log',
                instance_name: 'log-1',
                config: { http_endpoint: 'https://logs.example.com' },
              },
              {
                name: 'my-custom-plugin',
                instance_name: 'custom-1',
                config: { arbitrary: 123, nested: true },
              },
            ],
          }),
        ).toEqualTypeOf<Promise<ApplyResult>>();

        void kong.apply({
          plugins: [
            {
              name: 'http-log',
              instance_name: 'log-bad-field',
              // @ts-expect-error unknown config property on http-log
              config: { http_endpoint: 'https://logs.example.com', not_a_real_field: true },
            },
          ],
        });

        void kong.apply({
          plugins: [
            {
              name: 'http-log',
              instance_name: 'log-bad-type',
              // @ts-expect-error timeout must be a number
              config: { http_endpoint: 'https://logs.example.com', timeout: 'ten' },
            },
          ],
        });

        const variableConfig: ApplyConfig = {
          services: [{ name: 's1', host: 'example.com' }],
          plugins: [
            {
              name: 'http-log',
              instance_name: 'log-var',
              config: { http_endpoint: 'https://logs.example.com' },
            },
          ],
        };
        void kong.apply(variableConfig);

        void kong.apply({
          plugins: [
            // @ts-expect-error instance_name is required in ApplyConfig.plugins
            {
              name: 'http-log',
              config: { http_endpoint: 'https://logs.example.com' },
            },
            // @ts-expect-error config is required for http-log
            {
              name: 'http-log',
              instance_name: 'missing-config',
            },
          ],
        });

        void kong.apply({
          plugins: [
            { name: 'cors', instance_name: 'cors-default' },
            { name: 'my-custom-plugin', instance_name: 'custom-default' },
          ],
        });

        void kong.apply({});

        expectTypeOf<KongApplyError['failed']['action']>().toEqualTypeOf<
          'read' | 'create' | 'update' | 'delete'
        >();
        expectTypeOf<ApplyChange['action']>().toEqualTypeOf<
          'create' | 'update' | 'unchanged' | 'delete'
        >();
        expectTypeOf<ApplyOptions['signal']>().toEqualTypeOf<AbortSignal | undefined>();
      };

      expect(typeof typeChecks).toBe('function');
    });
  });
});

describe('Kong.apply target pruning across upstream references', () => {
  const UP_ID = '11111111-2222-4333-8444-555555555555';

  function queueEmptyPruneLists(fake: ReturnType<typeof createFakeFetch>, count: number): void {
    for (let i = 0; i < count; i += 1) {
      fake.json({ data: [], next: null });
    }
  }

  function summarizeRequests(fake: ReturnType<typeof createFakeFetch>): string[] {
    return fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`);
  }

  it('keeps target when upstream is declared by name and target references it by id', async () => {
    const storedTarget = {
      id: 't-1',
      upstream: { id: UP_ID },
      target: '10.0.0.1:80',
      tags: [MANAGED],
    };
    const fake = createFakeFetch()
      .json({ id: UP_ID, name: 'pool.test', tags: [MANAGED] })
      .json({ data: [storedTarget], next: null });
    queueEmptyPruneLists(fake, 4); // plugins, consumers, routes, services
    fake
      .json({ data: [storedTarget], next: null }) // prune targets via pool.test
      .json({ data: [storedTarget], next: null }) // prune targets via UP_ID
      .json({ data: [{ id: UP_ID, name: 'pool.test', tags: [MANAGED] }], next: null }); // upstreams
    queueEmptyPruneLists(fake, 4); // vaults, snis, ca_certificates, certificates

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply(
      {
        upstreams: [{ name: 'pool.test' }],
        targets: [{ upstream: UP_ID, target: '10.0.0.1:80' }],
      },
      { prune: true },
    );

    expect(result.dryRun).toBe(false);
    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 2, delete: 0 });
    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'pool.test', action: 'unchanged' },
      { type: 'targets', key: `${UP_ID}/10.0.0.1:80`, action: 'unchanged' },
    ]);
    expect(summarizeRequests(fake)).toEqual([
      'GET /upstreams/pool.test',
      `GET /upstreams/${UP_ID}/targets`,
      'GET /plugins',
      'GET /consumers',
      'GET /routes',
      'GET /services',
      'GET /upstreams/pool.test/targets',
      `GET /upstreams/${UP_ID}/targets`,
      'GET /upstreams',
      'GET /vaults',
      'GET /snis',
      'GET /ca_certificates',
      'GET /certificates',
    ]);
  });

  it('reports the same change list in dryRun as the real run when upstream name and target id both refer to one upstream', async () => {
    const storedTarget = {
      id: 't-1',
      upstream: { id: UP_ID },
      target: '10.0.0.1:80',
      tags: [MANAGED],
    };
    const fake = createFakeFetch()
      .json({ id: UP_ID, name: 'pool.test', tags: [MANAGED] })
      .json({ data: [storedTarget], next: null });
    queueEmptyPruneLists(fake, 4); // plugins, consumers, routes, services
    fake
      .json({ data: [storedTarget], next: null }) // prune targets via pool.test
      .json({ data: [storedTarget], next: null }) // prune targets via UP_ID
      .json({ data: [{ id: UP_ID, name: 'pool.test', tags: [MANAGED] }], next: null }); // upstreams
    queueEmptyPruneLists(fake, 4); // vaults, snis, ca_certificates, certificates

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply(
      {
        upstreams: [{ name: 'pool.test' }],
        targets: [{ upstream: UP_ID, target: '10.0.0.1:80' }],
      },
      { dryRun: true, prune: true },
    );

    expect(result.dryRun).toBe(true);
    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 2, delete: 0 });
    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'pool.test', action: 'unchanged' },
      { type: 'targets', key: `${UP_ID}/10.0.0.1:80`, action: 'unchanged' },
    ]);
    expect(summarizeRequests(fake)).toEqual([
      'GET /upstreams/pool.test',
      `GET /upstreams/${UP_ID}/targets`,
      'GET /plugins',
      'GET /consumers',
      'GET /routes',
      'GET /services',
      'GET /upstreams/pool.test/targets',
      `GET /upstreams/${UP_ID}/targets`,
      'GET /upstreams',
      'GET /vaults',
      'GET /snis',
      'GET /ca_certificates',
      'GET /certificates',
    ]);
  });

  it('unions desired targets across name and id references and deletes an undeclared target once', async () => {
    const t1 = { id: 't-1', upstream: { id: UP_ID }, target: '10.0.0.1:80', tags: [MANAGED] };
    const t2 = { id: 't-2', upstream: { id: UP_ID }, target: '10.0.0.2:80', tags: [MANAGED] };
    const t3 = { id: 't-3', upstream: { id: UP_ID }, target: '10.0.0.3:80', tags: [MANAGED] };
    const stored = [t1, t2, t3];

    const fake = createFakeFetch()
      .json({ data: stored, next: null }) // apply target 1 (pool.test)
      .json({ data: stored, next: null }); // apply target 2 (UP_ID)
    queueEmptyPruneLists(fake, 4); // plugins, consumers, routes, services
    fake
      .json({ data: stored, next: null }) // prune list via pool.test
      .json({ data: stored, next: null }) // prune list via UP_ID
      .empty(204); // DELETE t-3 via first ref (pool.test)
    queueEmptyPruneLists(fake, 5); // upstreams, vaults, snis, ca_certificates, certificates

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply(
      {
        targets: [
          { upstream: 'pool.test', target: '10.0.0.1:80' },
          { upstream: UP_ID, target: '10.0.0.2:80' },
        ],
      },
      { prune: true },
    );

    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 2, delete: 1 });
    expect(result.changes).toEqual([
      { type: 'targets', key: 'pool.test/10.0.0.1:80', action: 'unchanged' },
      { type: 'targets', key: `${UP_ID}/10.0.0.2:80`, action: 'unchanged' },
      { type: 'targets', key: 'pool.test/10.0.0.3:80', action: 'delete' },
    ]);
    expect(summarizeRequests(fake)).toEqual([
      'GET /upstreams/pool.test/targets',
      `GET /upstreams/${UP_ID}/targets`,
      'GET /plugins',
      'GET /consumers',
      'GET /routes',
      'GET /services',
      'GET /upstreams/pool.test/targets',
      `GET /upstreams/${UP_ID}/targets`,
      'DELETE /upstreams/pool.test/targets/t-3',
      'GET /upstreams',
      'GET /vaults',
      'GET /snis',
      'GET /ca_certificates',
      'GET /certificates',
    ]);
  });

  it('still deletes an undeclared managed target on a plain single-reference prune', async () => {
    const extraTarget = {
      id: 't-extra',
      upstream: { id: UP_ID },
      target: '10.0.0.9:80',
      tags: [MANAGED],
    };
    const fake = createFakeFetch().json({ id: UP_ID, name: 'pool.test', tags: [MANAGED] });
    queueEmptyPruneLists(fake, 4); // plugins, consumers, routes, services
    fake
      .json({ data: [extraTarget], next: null }) // prune targets via pool.test
      .empty(204) // DELETE t-extra
      .json({ data: [{ id: UP_ID, name: 'pool.test', tags: [MANAGED] }], next: null }); // upstreams
    queueEmptyPruneLists(fake, 4); // vaults, snis, ca_certificates, certificates

    const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
    const result = await kong.apply({ upstreams: [{ name: 'pool.test' }] }, { prune: true });

    expect(result.summary).toEqual({ create: 0, update: 0, unchanged: 1, delete: 1 });
    expect(result.changes).toEqual([
      { type: 'upstreams', key: 'pool.test', action: 'unchanged' },
      { type: 'targets', key: 'pool.test/10.0.0.9:80', action: 'delete' },
    ]);
    expect(summarizeRequests(fake)).toEqual([
      'GET /upstreams/pool.test',
      'GET /plugins',
      'GET /consumers',
      'GET /routes',
      'GET /services',
      'GET /upstreams/pool.test/targets',
      'DELETE /upstreams/pool.test/targets/t-extra',
      'GET /upstreams',
      'GET /vaults',
      'GET /snis',
      'GET /ca_certificates',
      'GET /certificates',
    ]);
  });
});
