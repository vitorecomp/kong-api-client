import { describe, expect, expectTypeOf, it } from 'vitest';
import { KongError } from '../../src/errors.js';
import type { Plugin } from '../../src/generated/entities.js';
import type { ReturnedConfigOf } from '../../src/generated/plugins.js';
import { PluginsResource } from '../../src/generated/resources.js';
import { PluginsApi, type EnableOptions } from '../../src/plugins.js';
import type { KongSchema } from '../../src/special/schemas.js';
import { Transport } from '../../src/transport.js';
import { captureHttpError } from '../support/errors.js';
import { createFakeFetch } from '../support/fake-fetch.js';
import { expectAbortedCall } from './abort-helper.js';

function makePluginsApi() {
  const fake = createFakeFetch();
  const transport = new Transport({
    adminUrl: 'http://localhost:8001',
    fetch: fake.fetch,
  });
  return { fake, plugins: new PluginsApi(transport) };
}

describe('PluginsApi', () => {
  it('extends PluginsResource and inherits collection and singleton methods', async () => {
    const { fake, plugins } = makePluginsApi();
    expect(plugins).toBeInstanceOf(PluginsResource);
    expect(plugins.basePath).toBe('/plugins');

    fake.json({ id: 'svc-1', host: 'example.com' });
    await plugins.service('p-1').get();
    expect(fake.requests[0]).toMatchObject({
      method: 'GET',
      url: 'http://localhost:8001/plugins/p-1/service',
    });
  });

  it('enables a global plugin with default instance_name when scope is omitted or empty', async () => {
    const { fake, plugins } = makePluginsApi();
    const res1 = { id: 'p-1', name: 'prometheus', instance_name: 'prometheus', config: {} };
    const res2 = { id: 'p-2', name: 'cors', instance_name: 'cors', config: {} };
    fake.json(res1).json(res2);

    const p1 = await plugins.enable('prometheus');
    const p2 = await plugins.enable('cors', { on: {} });

    expect(p1).toEqual(res1);
    expect(p2).toEqual(res2);
    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/prometheus',
      json: { name: 'prometheus', instance_name: 'prometheus' },
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/cors',
      json: { name: 'cors', instance_name: 'cors' },
    });
  });

  it('enables plugins scoped by service, route, consumer, and combinations using names or UUIDs', async () => {
    const { fake, plugins } = makePluginsApi();
    const svcUuid = '11111111-2222-4333-8444-555555555555';
    const routeUuid = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    const consumerUuid = '99999999-8888-4777-8666-555555555555';

    fake.json({ id: '1' }).json({ id: '2' }).json({ id: '3' }).json({ id: '4' }).json({ id: '5' });

    await plugins.enable('key-auth', { on: { service: 'billing' } });
    await plugins.enable('key-auth', { on: { route: 'checkout' } });
    await plugins.enable('rate-limiting', {
      on: { consumer: 'alice' },
      config: { minute: 10 },
    });
    await plugins.enable('rate-limiting', {
      on: { service: 'billing', route: 'checkout', consumer: 'alice' },
      config: { minute: 5 },
    });
    await plugins.enable('rate-limiting', {
      on: { service: svcUuid, route: routeUuid, consumer: consumerUuid },
      config: { minute: 2 },
    });

    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/key-auth.service.billing',
      json: {
        name: 'key-auth',
        instance_name: 'key-auth.service.billing',
        service: { name: 'billing' },
      },
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/key-auth.route.checkout',
      json: {
        name: 'key-auth',
        instance_name: 'key-auth.route.checkout',
        route: { name: 'checkout' },
      },
    });
    expect(fake.requests[2]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/rate-limiting.consumer.alice',
      json: {
        name: 'rate-limiting',
        instance_name: 'rate-limiting.consumer.alice',
        consumer: { username: 'alice' },
        config: { minute: 10 },
      },
    });
    expect(fake.requests[3]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/rate-limiting.service.billing.route.checkout.consumer.alice',
      json: {
        name: 'rate-limiting',
        instance_name: 'rate-limiting.service.billing.route.checkout.consumer.alice',
        service: { name: 'billing' },
        route: { name: 'checkout' },
        consumer: { username: 'alice' },
        config: { minute: 5 },
      },
    });
    expect(fake.requests[4]).toMatchObject({
      method: 'PUT',
      url: `http://localhost:8001/plugins/rate-limiting.service.${svcUuid}.route.${routeUuid}.consumer.${consumerUuid}`,
      json: {
        name: 'rate-limiting',
        instance_name: `rate-limiting.service.${svcUuid}.route.${routeUuid}.consumer.${consumerUuid}`,
        service: { id: svcUuid },
        route: { id: routeUuid },
        consumer: { id: consumerUuid },
        config: { minute: 2 },
      },
    });
  });

  it('encodes derived instance names with one-to-one ~XX hex escapes while keeping non-ASCII UTF-8', async () => {
    const { fake, plugins } = makePluginsApi();
    fake.json({ id: '1' }).json({ id: '2' }).json({ id: '3' }).json({ id: '4' }).json({ id: '5' });

    await plugins.enable('rate-limiting', {
      on: { consumer: 'john doe' },
    });
    await plugins.enable('rate-limiting', {
      on: { consumer: 'john-doe' },
    });
    await plugins.enable('cors', {
      on: { service: 'billing-pool.internal' },
    });
    await plugins.enable('rate-limiting', {
      on: { consumer: 'alice+ops@example.com:team/1 ok_~\t' },
    });
    await plugins.enable('rate-limiting', {
      on: { consumer: 'café_日本語~1.2-3' },
    });

    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/rate-limiting.consumer.john~20doe',
      json: {
        name: 'rate-limiting',
        instance_name: 'rate-limiting.consumer.john~20doe',
        consumer: { username: 'john doe' },
      },
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/rate-limiting.consumer.john-doe',
      json: {
        name: 'rate-limiting',
        instance_name: 'rate-limiting.consumer.john-doe',
        consumer: { username: 'john-doe' },
      },
    });
    expect(fake.requests[2]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/cors.service.billing-pool~2Einternal',
      json: {
        name: 'cors',
        instance_name: 'cors.service.billing-pool~2Einternal',
        service: { name: 'billing-pool.internal' },
      },
    });

    const expectedEncoded =
      'rate-limiting.consumer.alice~2Bops~40example~2Ecom~3Ateam~2F1~20ok_~7E~09';
    expect(fake.requests[3]).toMatchObject({
      method: 'PUT',
      url: `http://localhost:8001/plugins/${expectedEncoded}`,
      json: {
        name: 'rate-limiting',
        instance_name: expectedEncoded,
        consumer: { username: 'alice+ops@example.com:team/1 ok_~\t' },
      },
    });

    const expectedUtf8 = 'rate-limiting.consumer.café_日本語~7E1~2E2-3';
    expect(fake.requests[4]).toMatchObject({
      method: 'PUT',
      url: `http://localhost:8001/plugins/${encodeURIComponent(expectedUtf8)}`,
      json: {
        name: 'rate-limiting',
        instance_name: expectedUtf8,
        consumer: { username: 'café_日本語~1.2-3' },
      },
    });
  });

  it('never produces colliding derived instance names for distinct plugin names or scopes', async () => {
    const cases: Array<{
      name: string;
      on?: { service?: string; route?: string; consumer?: string };
    }> = [
      { name: 'rate-limiting' },
      { name: 'rate-limiting', on: { service: 'billing' } },
      { name: 'rate-limiting', on: { consumer: 'john doe' } },
      { name: 'rate-limiting', on: { consumer: 'john-doe' } },
      { name: 'rate-limiting', on: { consumer: 'john~20doe' } },
      { name: 'rate-limiting', on: { consumer: 'a@b.com' } },
      { name: 'rate-limiting', on: { consumer: 'a-b.com' } },
      { name: 'rate-limiting', on: { consumer: 'a-b-com' } },
      { name: 'rate-limiting', on: { service: 'a.route.b' } },
      { name: 'rate-limiting', on: { service: 'a', route: 'b' } },
      { name: 'rate-limiting', on: { service: 'a.consumer.b' } },
      { name: 'rate-limiting', on: { service: 'a', consumer: 'b' } },
      { name: 'rate-limiting', on: { route: 'a.consumer.b' } },
      { name: 'rate-limiting', on: { route: 'a', consumer: 'b' } },
      { name: 'rate-limiting.service.billing' },
      { name: 'rate-limiting', on: { service: '' } },
    ];

    const { fake, plugins } = makePluginsApi();
    for (let i = 0; i < cases.length; i += 1) {
      fake.json({ id: `p-${i}` });
    }

    for (const entry of cases) {
      await plugins.enable(entry.name, { on: entry.on });
    }

    const derivedNames = fake.requests.map((req) => {
      const body = req.json as { instance_name: string };
      return body.instance_name;
    });

    expect(new Set(derivedNames).size).toBe(cases.length);
  });

  it('passes explicit instanceName, enabled, protocols, tags, and config through', async () => {
    const { fake, plugins } = makePluginsApi();
    fake.json({
      id: 'p-1',
      name: 'http-log',
      config: { http_endpoint: 'https://logs.example.com' },
    });

    const plugin = await plugins.enable('http-log', {
      on: { route: 'api' },
      instanceName: 'custom.log_1~prod',
      config: { http_endpoint: 'https://logs.example.com' },
      enabled: false,
      protocols: ['http', 'https'],
      tags: ['env:prod', 'logging'],
    });

    expectTypeOf(plugin).toEqualTypeOf<Plugin<'http-log'>>();
    expectTypeOf(plugin.config).toEqualTypeOf<ReturnedConfigOf<'http-log'>>();
    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/custom.log_1~prod',
      json: {
        name: 'http-log',
        instance_name: 'custom.log_1~prod',
        route: { name: 'api' },
        config: { http_endpoint: 'https://logs.example.com' },
        enabled: false,
        protocols: ['http', 'https'],
        tags: ['env:prod', 'logging'],
      },
    });
  });

  it('rejects empty or dot-segment explicit instanceName without sending a request', async () => {
    const { fake, plugins } = makePluginsApi();

    await expect(plugins.enable('cors', { instanceName: '' })).rejects.toThrow(KongError);
    await expect(plugins.enable('cors', { instanceName: '.' })).rejects.toThrow(KongError);
    await expect(plugins.enable('cors', { instanceName: '..' })).rejects.toThrow(KongError);
    expect(fake.requests).toHaveLength(0);
  });

  describe('enable() adoption on 409 conflict', () => {
    const svcId = '11111111-1111-4111-8111-111111111111';
    const routeId = '22222222-2222-4222-8222-222222222222';
    const consumerId = '33333333-3333-4333-8333-333333333333';

    it('adopts an existing unnamed plugin on route scope while skipping mismatched scopes and names', async () => {
      const { fake, plugins } = makePluginsApi();
      const existingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
      const adopted = {
        id: existingId,
        name: 'key-auth',
        instance_name: 'key-auth.route.checkout',
        route: { id: routeId },
        service: null,
        consumer: null,
        config: { key_names: ['X-New-Key'] },
      };
      fake
        .json(
          {
            name: 'unique constraint violation',
            code: 5,
            message: 'UNIQUE violation detected',
            fields: {
              name: 'key-auth',
              service: null,
              route: { id: routeId },
              consumer: null,
              consumer_group: null,
            },
          },
          409,
        )
        .json({
          data: [
            // Same route, different plugin name -> must be skipped
            {
              id: 'other-plugin-id',
              name: 'cors',
              instance_name: null,
              service: null,
              route: { id: routeId },
              consumer: null,
            },
            // Same name & route, different consumer -> must be skipped
            {
              id: 'other-id',
              name: 'key-auth',
              instance_name: null,
              service: null,
              route: { id: routeId },
              consumer: { id: consumerId },
            },
            // Exact scope match
            {
              id: existingId,
              name: 'key-auth',
              instance_name: null,
              service: null,
              route: { id: routeId },
              consumer: null,
            },
          ],
          next: null,
        })
        .json(adopted);

      const result = await plugins.enable('key-auth', {
        on: { route: 'checkout' },
        config: { key_names: ['X-New-Key'] },
      });

      expect(result).toEqual(adopted);
      expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
        'PUT http://localhost:8001/plugins/key-auth.route.checkout',
        `GET http://localhost:8001/routes/${routeId}/plugins`,
        `PUT http://localhost:8001/plugins/${existingId}`,
      ]);
      expect(fake.requests[2]?.json).toEqual({
        name: 'key-auth',
        instance_name: 'key-auth.route.checkout',
        route: { name: 'checkout' },
        config: { key_names: ['X-New-Key'] },
      });
    });

    it('adopts an existing unnamed plugin on service scope', async () => {
      const { fake, plugins } = makePluginsApi();
      const existingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
      fake
        .json(
          {
            name: 'unique constraint violation',
            fields: {
              name: 'cors',
              service: { id: svcId },
              route: null,
              consumer: null,
            },
          },
          409,
        )
        .json({
          data: [
            {
              id: existingId,
              name: 'cors',
              instance_name: null,
              service: { id: svcId },
              route: null,
              consumer: null,
            },
          ],
          next: null,
        })
        .json({ id: existingId, name: 'cors', instance_name: 'cors.service.billing', config: {} });

      const result = await plugins.enable('cors', { on: { service: 'billing' } });
      expect(result.id).toBe(existingId);
      expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
        'PUT http://localhost:8001/plugins/cors.service.billing',
        `GET http://localhost:8001/services/${svcId}/plugins`,
        `PUT http://localhost:8001/plugins/${existingId}`,
      ]);
    });

    it('adopts an existing unnamed plugin on consumer scope', async () => {
      const { fake, plugins } = makePluginsApi();
      const existingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
      fake
        .json(
          {
            name: 'unique constraint violation',
            fields: {
              name: 'rate-limiting',
              service: null,
              route: null,
              consumer: { id: consumerId },
            },
          },
          409,
        )
        .json({
          data: [
            {
              id: existingId,
              name: 'rate-limiting',
              instance_name: null,
              service: null,
              route: null,
              consumer: { id: consumerId },
            },
          ],
          next: null,
        })
        .json({
          id: existingId,
          name: 'rate-limiting',
          instance_name: 'rate-limiting.consumer.alice',
          config: { minute: 10 },
        });

      const result = await plugins.enable('rate-limiting', {
        on: { consumer: 'alice' },
        config: { minute: 10 },
      });
      expect(result.id).toBe(existingId);
      expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
        'PUT http://localhost:8001/plugins/rate-limiting.consumer.alice',
        `GET http://localhost:8001/consumers/${consumerId}/plugins`,
        `PUT http://localhost:8001/plugins/${existingId}`,
      ]);
    });

    it('adopts an existing unnamed plugin on combined service and consumer scope', async () => {
      const { fake, plugins } = makePluginsApi();
      const existingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
      fake
        .json(
          {
            name: 'unique constraint violation',
            fields: {
              name: 'rate-limiting',
              service: { id: svcId },
              route: null,
              consumer: { id: consumerId },
            },
          },
          409,
        )
        .json({
          data: [
            {
              id: 'svc-only-id',
              name: 'rate-limiting',
              instance_name: null,
              service: { id: svcId },
              route: null,
              consumer: null,
            },
            {
              id: existingId,
              name: 'rate-limiting',
              instance_name: null,
              service: { id: svcId },
              route: null,
              consumer: { id: consumerId },
            },
          ],
          next: null,
        })
        .json({ id: existingId, name: 'rate-limiting', config: { minute: 5 } });

      const result = await plugins.enable('rate-limiting', {
        on: { service: 'billing', consumer: 'alice' },
        config: { minute: 5 },
      });
      expect(result.id).toBe(existingId);
      expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
        'PUT http://localhost:8001/plugins/rate-limiting.service.billing.consumer.alice',
        `GET http://localhost:8001/services/${svcId}/plugins`,
        `PUT http://localhost:8001/plugins/${existingId}`,
      ]);
    });

    it('adopts an existing unnamed global plugin across multiple pages', async () => {
      const { fake, plugins } = makePluginsApi();
      const existingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
      fake
        .json(
          {
            name: 'unique constraint violation',
            fields: {
              name: 'prometheus',
              service: null,
              route: null,
              consumer: null,
            },
          },
          409,
        )
        .json({
          data: [
            {
              id: 'scoped-prom',
              name: 'prometheus',
              instance_name: null,
              service: { id: svcId },
              route: null,
              consumer: null,
            },
          ],
          offset: 'page-2',
          next: '/plugins?offset=page-2',
        })
        .json({
          data: [
            {
              id: existingId,
              name: 'prometheus',
              instance_name: null,
              service: null,
              route: null,
              consumer: null,
            },
          ],
          next: null,
        })
        .json({ id: existingId, name: 'prometheus', instance_name: 'prometheus', config: {} });

      const result = await plugins.enable('prometheus', {
        config: { status_code_metrics: true },
      });
      expect(result.id).toBe(existingId);
      expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
        'PUT http://localhost:8001/plugins/prometheus',
        'GET http://localhost:8001/plugins',
        'GET http://localhost:8001/plugins?offset=page-2',
        `PUT http://localhost:8001/plugins/${existingId}`,
      ]);
    });

    it('does not adopt a differently named plugin on the same scope and rethrows the 409', async () => {
      const { fake, plugins } = makePluginsApi();
      fake
        .json(
          {
            name: 'unique constraint violation',
            code: 5,
            message: 'UNIQUE violation detected',
            fields: {
              name: 'key-auth',
              service: null,
              route: { id: routeId },
              consumer: null,
            },
          },
          409,
        )
        .json({
          data: [
            {
              id: 'cors-on-same-route',
              name: 'cors',
              instance_name: null,
              service: null,
              route: { id: routeId },
              consumer: null,
            },
          ],
          next: null,
        });

      const error = await captureHttpError(
        plugins.enable('key-auth', { on: { route: 'checkout' } }),
      );
      expect(error.status).toBe(409);
      expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
        'PUT http://localhost:8001/plugins/key-auth.route.checkout',
        `GET http://localhost:8001/routes/${routeId}/plugins`,
      ]);
    });

    it('rethrows 409 on instance_name collision without attempting lookup', async () => {
      const { fake, plugins } = makePluginsApi();
      fake.json(
        {
          name: 'unique constraint violation',
          code: 5,
          message: 'UNIQUE violation detected on \'{instance_name="shared"}\'',
          fields: { instance_name: 'shared' },
        },
        409,
      );

      const error = await captureHttpError(
        plugins.enable('correlation-id', {
          on: { route: 'route-b' },
          instanceName: 'shared',
        }),
      );
      expect(error.status).toBe(409);
      expect(error.fields).toEqual({ instance_name: 'shared' });
      expect(fake.requests).toHaveLength(1);
    });

    it('rethrows the original 409 error when scope lookup finds no matching plugin', async () => {
      const { fake, plugins } = makePluginsApi();
      fake
        .json(
          {
            name: 'unique constraint violation',
            code: 5,
            message: 'UNIQUE violation detected',
            fields: {
              name: 'key-auth',
              service: null,
              route: { id: routeId },
              consumer: null,
            },
          },
          409,
        )
        .json({ data: [], next: null });

      const error = await captureHttpError(plugins.enable('key-auth', { on: { route: routeId } }));
      expect(error.status).toBe(409);
      expect(error.kongName).toBe('unique constraint violation');
      expect(error.fields?.route).toEqual({ id: routeId });
      expect(fake.requests).toHaveLength(2);
    });

    it('rethrows non-409 errors and non-scope 409 errors without lookup', async () => {
      const { fake, plugins } = makePluginsApi();
      fake
        .json({ name: 'schema violation', message: 'invalid config' }, 400)
        .json({ name: 'conflict', message: 'other 409' }, 409)
        .json({ name: 'unique constraint violation', fields: { name: 'cors', route: 'bad' } }, 409);

      await expect(plugins.enable('cors')).rejects.toMatchObject({ status: 400 });
      await expect(plugins.enable('cors')).rejects.toMatchObject({ status: 409 });
      await expect(plugins.enable('cors')).rejects.toMatchObject({ status: 409 });
      expect(fake.requests).toHaveLength(3);
    });
  });

  describe('findOnScope', () => {
    const svcId = '11111111-1111-4111-8111-111111111111';
    const routeId = '22222222-2222-4222-8222-222222222222';
    const consumerId = '33333333-3333-4333-8333-333333333333';

    it('returns matching plugin or undefined and normalizes omitted scope fields', async () => {
      const { fake, plugins } = makePluginsApi();
      fake.json({
        data: [
          {
            id: 'p-1',
            name: 'cors',
            instance_name: null,
            service: null,
            route: null,
            consumer: null,
          },
        ],
        next: null,
      });
      const found = await plugins.findOnScope('cors', {});
      expect(found?.id).toBe('p-1');

      fake.json({ data: [], next: null });
      const missing = await plugins.findOnScope('key-auth', { service: null });
      expect(missing).toBeUndefined();
    });

    it('ignores a differently named plugin on the exact same scope', async () => {
      const { fake, plugins } = makePluginsApi();
      fake.json({
        data: [
          {
            id: 'other-cors',
            name: 'cors',
            instance_name: null,
            service: null,
            route: { id: routeId },
            consumer: null,
          },
        ],
        next: null,
      });

      const missing = await plugins.findOnScope('key-auth', { route: routeId });
      expect(missing).toBeUndefined();
      expect(fake.requests[0]?.url).toBe(`http://localhost:8001/routes/${routeId}/plugins`);

      fake.json({
        data: [
          {
            id: 'other-cors',
            name: 'cors',
            instance_name: null,
            service: null,
            route: { id: routeId },
            consumer: null,
          },
          {
            id: 'target-key-auth',
            name: 'key-auth',
            instance_name: null,
            service: null,
            route: { id: routeId },
            consumer: null,
          },
        ],
        next: null,
      });

      const matched = await plugins.findOnScope('key-auth', { route: routeId });
      expect(matched?.id).toBe('target-key-auth');
    });

    it('requires exact equality on all three scope refs in either listing order', async () => {
      const serviceAndRoute = {
        id: 'p-svc-route',
        name: 'rate-limiting',
        instance_name: null,
        service: { id: svcId },
        route: { id: routeId },
        consumer: null,
      };
      const serviceAndConsumer = {
        id: 'p-svc-consumer',
        name: 'rate-limiting',
        instance_name: null,
        service: { id: svcId },
        route: null,
        consumer: { id: consumerId },
      };
      const serviceOnly = {
        id: 'p-svc-only',
        name: 'rate-limiting',
        instance_name: null,
        service: { id: svcId },
        route: null,
        consumer: null,
      };
      const routeOnly = {
        id: 'p-route-only',
        name: 'rate-limiting',
        instance_name: null,
        service: null,
        route: { id: routeId },
        consumer: null,
      };

      for (const listing of [
        [serviceAndRoute, serviceAndConsumer, serviceOnly],
        [serviceOnly, serviceAndRoute, serviceAndConsumer],
      ]) {
        const { fake, plugins } = makePluginsApi();
        fake.json({ data: listing, next: null });
        const found = await plugins.findOnScope('rate-limiting', { service: svcId });
        expect(found?.id).toBe('p-svc-only');
        expect(fake.requests[0]?.url).toBe(`http://localhost:8001/services/${svcId}/plugins`);
      }

      {
        const { fake, plugins } = makePluginsApi();
        fake.json({ data: [serviceAndRoute], next: null });
        const missing = await plugins.findOnScope('rate-limiting', { service: svcId });
        expect(missing).toBeUndefined();
      }

      for (const listing of [
        [serviceAndRoute, routeOnly],
        [routeOnly, serviceAndRoute],
      ]) {
        const { fake, plugins } = makePluginsApi();
        fake.json({ data: listing, next: null });
        const found = await plugins.findOnScope('rate-limiting', { route: routeId });
        expect(found?.id).toBe('p-route-only');
        expect(fake.requests[0]?.url).toBe(`http://localhost:8001/routes/${routeId}/plugins`);
      }
    });
  });

  it('narrows returned plugin config type by plugin name at runtime', async () => {
    const { fake, plugins } = makePluginsApi();
    fake
      .json({ id: 'p-1', name: 'http-log', config: { http_endpoint: 'https://x' } })
      .json({ id: 'p-2', name: 'my-custom-plugin', config: { anything: 1 } });

    const known = await plugins.enable('http-log', {
      config: { http_endpoint: 'https://x' },
    });
    expectTypeOf(known).toEqualTypeOf<Plugin<'http-log'>>();
    expectTypeOf(known.config).toEqualTypeOf<ReturnedConfigOf<'http-log'>>();
    expect(known.config.http_endpoint).toBe('https://x');

    const custom = await plugins.enable('my-custom-plugin', {
      config: { anything: 1, nested: { ok: true } },
    });
    expectTypeOf(custom).toEqualTypeOf<Plugin<'my-custom-plugin'>>();
    expectTypeOf(custom.config).toEqualTypeOf<Record<string, unknown>>();
    expect(custom.config).toEqual({ anything: 1 });
  });

  it('unwraps enabled plugin names from GET /plugins/enabled', async () => {
    const { fake, plugins } = makePluginsApi();
    fake.json({ enabled_plugins: ['key-auth', 'rate-limiting', 'cors'] });

    const names = await plugins.enabledNames();

    expect(names).toEqual(['key-auth', 'rate-limiting', 'cors']);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({
      method: 'GET',
      url: 'http://localhost:8001/plugins/enabled',
    });
  });

  it('fetches legacy plugin schema via GET /plugins/schema/{name}', async () => {
    const { fake, plugins } = makePluginsApi();
    const schema = { fields: [{ key_names: { type: 'array' } }], entity_checks: [] };
    fake.json(schema);

    const result = await plugins.schema('key-auth/v1');

    expectTypeOf(result).toEqualTypeOf<KongSchema>();
    expect(result).toEqual(schema);
    expect(fake.requests[0]).toMatchObject({
      method: 'GET',
      url: 'http://localhost:8001/plugins/schema/key-auth%2Fv1',
    });
  });

  it('rejects an empty plugin name in schema() without sending a request', async () => {
    const { fake, plugins } = makePluginsApi();

    await expect(plugins.schema('')).rejects.toThrow(KongError);
    expect(fake.requests).toHaveLength(0);
  });

  it('forwards AbortSignal on all PluginsApi methods and rejects when pre-aborted', async () => {
    const { fake, plugins } = makePluginsApi();

    await expectAbortedCall(fake, (signal) => plugins.enable('cors', { signal }));
    await expectAbortedCall(fake, (signal) => plugins.findOnScope('cors', {}, { signal }));
    await expectAbortedCall(fake, (signal) =>
      plugins.findOnScope('cors', { route: 'r1' }, { signal }),
    );
    await expectAbortedCall(fake, (signal) => plugins.enabledNames({ signal }));
    await expectAbortedCall(fake, (signal) => plugins.schema('key-auth', { signal }));
  });

  it('forwards AbortSignal across every step of enable() 409 adoption', async () => {
    const routeId = '22222222-2222-4222-8222-222222222222';
    const existingId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

    // 1. Abort after 409 stops before findOnScope lookup
    {
      const controller = new AbortController();
      const reason = new Error('aborted after 409');
      const { fake, plugins } = makePluginsApi();
      fake.handler(() => {
        controller.abort(reason);
        return new Response(
          JSON.stringify({
            name: 'unique constraint violation',
            fields: { name: 'key-auth', service: null, route: { id: routeId }, consumer: null },
          }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        );
      });

      await expect(
        plugins.enable('key-auth', { on: { route: 'checkout' }, signal: controller.signal }),
      ).rejects.toBe(reason);
      expect(fake.requests).toHaveLength(1);
    }

    // 2. Abort during findOnScope stops before adoption PUT
    {
      const controller = new AbortController();
      const reason = new Error('aborted after scope lookup');
      const { fake, plugins } = makePluginsApi();
      fake
        .json(
          {
            name: 'unique constraint violation',
            fields: { name: 'key-auth', service: null, route: { id: routeId }, consumer: null },
          },
          409,
        )
        .handler(() => {
          controller.abort(reason);
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: existingId,
                  name: 'key-auth',
                  instance_name: null,
                  service: null,
                  route: { id: routeId },
                  consumer: null,
                },
              ],
              next: null,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        });

      await expect(
        plugins.enable('key-auth', { on: { route: 'checkout' }, signal: controller.signal }),
      ).rejects.toBe(reason);
      expect(fake.requests).toHaveLength(2);
    }
  });

  describe('type constraints (enforced by tsc)', () => {
    it('requires config only on plugins with required fields and rejects unknown fields in enable()', () => {
      const { plugins } = makePluginsApi();

      const typeErrors = async () => {
        // @ts-expect-error options with config is required for http-log
        await plugins.enable('http-log');
        await plugins.enable(
          'http-log',
          // @ts-expect-error config is required inside EnableOptions<'http-log'>
          {
            on: { service: 'svc' },
          },
        );
        // @ts-expect-error config is required in EnableOptions<'http-log'>
        const missingEnableConfig: EnableOptions<'http-log'> = {};
        const optionalCors: EnableOptions<'cors'> = {};
        await plugins.enable('cors');
        await plugins.enable('cors', optionalCors);
        await plugins.enable('my-custom-plugin');
        const dynamicName: string = 'http-log';
        await plugins.enable(dynamicName);
        await plugins.enable('http-log', {
          // @ts-expect-error unknown field on a known plugin
          config: { http_endpoint: 'https://x', nope: true },
        });
        return missingEnableConfig;
      };
      expect(typeof typeErrors).toBe('function');
    });
  });
});
