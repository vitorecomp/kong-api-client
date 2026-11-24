import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { expandServiceUrl } from '../../src/apply/url.js';
import type { ApplyConfig } from '../../src/index.js';
import { deleteIgnoringNotFound } from '../support/crud.js';
import { TLS_FIXTURES } from '../support/fixtures/tls/index.js';
import { liveKong, unique } from '../support/live.js';

function createCountingKong() {
  const methods: string[] = [];
  const kong = liveKong({
    fetch: (input, init) => {
      const method = (
        init?.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase();
      methods.push(method);
      return globalThis.fetch(input, init);
    },
  });
  return {
    kong,
    methods,
    resetCounts: () => {
      methods.length = 0;
    },
    writeCount: () => methods.filter((m) => m !== 'GET').length,
  };
}

describe('Kong.apply live tests', () => {
  it('creates, idempotently re-applies with zero writes, updates every resource type, and supports dryRun', async () => {
    const { kong, resetCounts, writeCount } = createCountingKong();
    const tag = unique('apply-full');
    const certId = randomUUID();
    const caCertId = randomUUID();
    const sniName = `${unique('apply-sni')}.example.invalid`;
    const vaultPrefix = unique('apply-vlt').toLowerCase();
    const upstreamName = `${unique('apply-up')}.example.invalid`;
    const serviceName = unique('apply-svc');
    const routeName = unique('apply-route');
    const routePath = `/${unique('apply-p')}`;
    const consumerName = unique('apply-user');
    const svcPluginName = unique('apply-svc-plug');
    const routePluginName = unique('apply-rt-plug');

    const baseConfig: ApplyConfig<['correlation-id', 'cors']> = {
      certificates: [
        {
          id: certId,
          cert: TLS_FIXTURES.rsaCert,
          key: TLS_FIXTURES.rsaKey,
        },
      ],
      ca_certificates: [
        {
          id: caCertId,
          cert: TLS_FIXTURES.ca1,
        },
      ],
      snis: [
        {
          name: sniName,
          certificate: { id: certId },
        },
      ],
      vaults: [
        {
          prefix: vaultPrefix,
          name: 'env',
          description: 'initial description',
          config: { prefix: 'KONG_APPLY_TEST_' },
        },
      ],
      upstreams: [
        {
          name: upstreamName,
          slots: 200,
        },
      ],
      targets: [
        { upstream: upstreamName, target: '10.0.1.1:8080', weight: 50 },
        { upstream: upstreamName, target: '10.0.1.2:8080', weight: 100 },
      ],
      services: [
        {
          name: serviceName,
          url: 'http://upstream:8080/echo',
          retries: 5,
        },
      ],
      routes: [
        {
          name: routeName,
          service: { name: serviceName },
          paths: [routePath],
          protocols: ['http', 'https'],
          regex_priority: 10,
        },
      ],
      consumers: [
        {
          username: consumerName,
          custom_id: 'cid-v1',
        },
      ],
      plugins: [
        {
          name: 'correlation-id',
          instance_name: svcPluginName,
          service: { name: serviceName },
          config: { header_name: 'X-Apply-One' },
        },
        {
          name: 'cors',
          instance_name: routePluginName,
          route: { name: routeName },
          enabled: true,
          config: { credentials: false },
        },
      ],
    };

    try {
      // 1. First run: every entity created
      const first = await kong.apply(baseConfig, { tag });
      expect(first.dryRun).toBe(false);
      expect(first.summary).toEqual({ create: 12, update: 0, unchanged: 0, delete: 0 });
      expect(first.changes.every((c) => c.action === 'create')).toBe(true);

      // 2. Second run: every entity unchanged, ZERO write requests
      resetCounts();
      const second = await kong.apply(baseConfig, { tag });
      expect(second.summary).toEqual({ create: 0, update: 0, unchanged: 12, delete: 0 });
      expect(second.changes.every((c) => c.action === 'unchanged')).toBe(true);
      expect(writeCount()).toBe(0);

      // 3. Change one field of every type
      const extraCaTag = unique('ca-upd');
      const extraSniTag = unique('sni-upd');
      const updatedConfig: ApplyConfig<['correlation-id', 'cors']> = {
        certificates: [
          {
            id: certId,
            cert: TLS_FIXTURES.rsaCert,
            key: TLS_FIXTURES.rsaKey,
            cert_alt: TLS_FIXTURES.ecdsaCert,
            key_alt: TLS_FIXTURES.ecdsaKey,
          },
        ],
        ca_certificates: [
          {
            id: caCertId,
            cert: TLS_FIXTURES.ca1,
            tags: [extraCaTag],
          },
        ],
        snis: [
          {
            name: sniName,
            certificate: { id: certId },
            tags: [extraSniTag],
          },
        ],
        vaults: [
          {
            prefix: vaultPrefix,
            name: 'env',
            description: 'updated description',
            config: { prefix: 'KONG_APPLY_TEST_' },
          },
        ],
        upstreams: [
          {
            name: upstreamName,
            slots: 400,
          },
        ],
        targets: [
          { upstream: upstreamName, target: '10.0.1.1:8080', weight: 80 },
          { upstream: upstreamName, target: '10.0.1.2:8080', weight: 100 },
        ],
        services: [
          {
            name: serviceName,
            url: 'http://upstream:8080/echo',
            retries: 9,
          },
        ],
        routes: [
          {
            name: routeName,
            service: { name: serviceName },
            paths: [routePath],
            protocols: ['https', 'http'],
            regex_priority: 25,
          },
        ],
        consumers: [
          {
            username: consumerName,
            custom_id: 'cid-v2',
          },
        ],
        plugins: [
          {
            name: 'correlation-id',
            instance_name: svcPluginName,
            service: { name: serviceName },
            config: { header_name: 'X-Apply-Two' },
          },
          {
            name: 'cors',
            instance_name: routePluginName,
            route: { name: routeName },
            enabled: false,
            config: { credentials: false },
          },
        ],
      };

      const third = await kong.apply(updatedConfig, { tag });
      expect(third.summary).toEqual({ create: 0, update: 11, unchanged: 1, delete: 0 });
      expect(third.changes).toEqual([
        { type: 'certificates', key: certId, action: 'update', fields: ['cert_alt', 'key_alt'] },
        { type: 'ca_certificates', key: caCertId, action: 'update', fields: ['tags'] },
        { type: 'snis', key: sniName, action: 'update', fields: ['tags'] },
        { type: 'vaults', key: vaultPrefix, action: 'update', fields: ['description'] },
        { type: 'upstreams', key: upstreamName, action: 'update', fields: ['slots'] },
        {
          type: 'targets',
          key: `${upstreamName}/10.0.1.1:8080`,
          action: 'update',
          fields: ['weight'],
        },
        { type: 'targets', key: `${upstreamName}/10.0.1.2:8080`, action: 'unchanged' },
        { type: 'services', key: serviceName, action: 'update', fields: ['retries'] },
        { type: 'routes', key: routeName, action: 'update', fields: ['regex_priority'] },
        { type: 'consumers', key: consumerName, action: 'update', fields: ['custom_id'] },
        { type: 'plugins', key: svcPluginName, action: 'update', fields: ['config'] },
        { type: 'plugins', key: routePluginName, action: 'update', fields: ['enabled'] },
      ]);

      // Verify fresh reads reflect every update
      expect((await kong.certificates.get(certId)).cert_alt).toBe(TLS_FIXTURES.ecdsaCert);
      expect((await kong.caCertificates.get(caCertId)).tags).toContain(extraCaTag);
      expect((await kong.snis.get(sniName)).tags).toContain(extraSniTag);
      expect((await kong.vaults.get(vaultPrefix)).description).toBe('updated description');
      expect((await kong.upstreams.get(upstreamName)).slots).toBe(400);
      const liveTargets = await kong.upstreams.targets(upstreamName).all();
      expect(liveTargets.find((t) => t.target === '10.0.1.1:8080')?.weight).toBe(80);
      expect((await kong.services.get(serviceName)).retries).toBe(9);
      expect((await kong.routes.get(routeName)).regex_priority).toBe(25);
      expect((await kong.consumers.get(consumerName)).custom_id).toBe('cid-v2');
      const liveSvcPlugin = await kong.plugins.get(svcPluginName);
      expect(liveSvcPlugin.config).toMatchObject({ header_name: 'X-Apply-Two' });
      expect((await kong.plugins.get(routePluginName)).enabled).toBe(false);

      // 4. Dry run of a further changed config: reports changes without mutating Kong
      resetCounts();
      const dryRunResult = await kong.apply(
        {
          services: [
            {
              name: serviceName,
              url: 'http://upstream:8080/echo',
              retries: 12,
            },
          ],
          consumers: [
            {
              username: consumerName,
              custom_id: 'cid-dry-run',
            },
          ],
        },
        { dryRun: true, tag },
      );
      expect(dryRunResult.dryRun).toBe(true);
      expect(dryRunResult.changes).toEqual([
        { type: 'services', key: serviceName, action: 'update', fields: ['retries'] },
        { type: 'consumers', key: consumerName, action: 'update', fields: ['custom_id'] },
      ]);
      expect(writeCount()).toBe(0);
      expect((await kong.services.get(serviceName)).retries).toBe(9);
      expect((await kong.consumers.get(consumerName)).custom_id).toBe('cid-v2');
    } finally {
      await kong.apply({}, { prune: true, tag });
    }
  });

  it('adds the managed tag to an existing untagged entity while preserving existing tags', async () => {
    const kong = liveKong();
    const tag = unique('apply-adopt');
    const serviceName = unique('adopt-svc');
    const userTag = unique('keep-user-tag');

    const created = await kong.services.create({
      name: serviceName,
      host: 'upstream',
      port: 8080,
      tags: [userTag],
    });

    try {
      const first = await kong.apply(
        {
          services: [{ name: serviceName, host: 'upstream', port: 8080 }],
        },
        { tag },
      );
      expect(first.changes).toEqual([
        { type: 'services', key: serviceName, action: 'update', fields: ['tags'] },
      ]);

      const fetched = await kong.services.get(created.id);
      expect(fetched.tags).toEqual(expect.arrayContaining([userTag, tag]));
      expect(fetched.tags).toHaveLength(2);

      const second = await kong.apply(
        {
          services: [{ name: serviceName, host: 'upstream', port: 8080 }],
        },
        { tag },
      );
      expect(second.changes).toEqual([{ type: 'services', key: serviceName, action: 'unchanged' }]);
    } finally {
      await deleteIgnoringNotFound(() => kong.services.delete(created.id));
    }
  });

  it('adopts an existing plugin created without instance_name, keeping its id and setting instance_name', async () => {
    const { kong, resetCounts, writeCount } = createCountingKong();
    const tag = unique('apply-adopt-plug');
    const serviceName = unique('adopt-plug-svc');
    const routeName = unique('adopt-plug-rt');
    const pluginInstance = unique('adopt-plug-inst');

    const service = await kong.services.create({
      name: serviceName,
      host: 'upstream',
      port: 8080,
      tags: [tag],
    });
    const route = await kong.services.routes(service.id).create({
      name: routeName,
      paths: [`/${unique('adopt-plug')}`],
      protocols: ['http', 'https'],
      tags: [tag],
    });
    // Create a plugin without instance_name (as Kong Manager, decK, or plain create() would)
    const preExisting = await kong.routes.plugins(route.id).create({
      name: 'correlation-id',
      config: {
        header_name: 'X-Pre-Existing',
        echo_downstream: true,
      },
    });
    expect(preExisting.instance_name).toBeNull();

    try {
      const first = await kong.apply(
        {
          services: [{ name: serviceName, host: 'upstream', port: 8080 }],
          routes: [
            {
              name: routeName,
              service: { name: serviceName },
              paths: route.paths ?? [],
              protocols: ['http', 'https'],
            },
          ],
          plugins: [
            {
              name: 'correlation-id',
              instance_name: pluginInstance,
              route: { name: routeName },
              config: { header_name: 'X-Pre-Existing' },
            },
          ],
        },
        { tag },
      );

      expect(first.changes).toEqual([
        { type: 'services', key: serviceName, action: 'unchanged' },
        { type: 'routes', key: routeName, action: 'unchanged' },
        {
          type: 'plugins',
          key: pluginInstance,
          action: 'update',
          fields: ['instance_name', 'tags'],
        },
      ]);

      const adopted = await kong.plugins.get(pluginInstance);
      expect(adopted.id).toBe(preExisting.id);
      expect(adopted.instance_name).toBe(pluginInstance);
      expect(adopted.tags).toContain(tag);
      expect(adopted.config).toMatchObject({
        header_name: 'X-Pre-Existing',
        echo_downstream: true,
      });

      // Second run is idempotent with zero write requests
      resetCounts();
      const second = await kong.apply(
        {
          services: [{ name: serviceName, host: 'upstream', port: 8080 }],
          routes: [
            {
              name: routeName,
              service: { name: serviceName },
              paths: route.paths ?? [],
              protocols: ['http', 'https'],
            },
          ],
          plugins: [
            {
              name: 'correlation-id',
              instance_name: pluginInstance,
              route: { name: routeName },
              config: { header_name: 'X-Pre-Existing' },
            },
          ],
        },
        { tag },
      );
      expect(second.summary).toEqual({ create: 0, update: 0, unchanged: 3, delete: 0 });
      expect(writeCount()).toBe(0);
    } finally {
      await deleteIgnoringNotFound(() => kong.plugins.delete(preExisting.id));
      await deleteIgnoringNotFound(() => kong.routes.delete(route.id));
      await deleteIgnoringNotFound(() => kong.services.delete(service.id));
    }
  });

  it('prunes dropped managed entities and targets while leaving untagged and other-tag entities untouched', async () => {
    const kong = liveKong();
    const tagA = unique('apply-prune-a');
    const tagB = unique('apply-prune-b');
    const keepSvc = unique('prune-keep');
    const dropSvc = unique('prune-drop');
    const untaggedSvc = unique('prune-untagged');
    const otherTagSvc = unique('prune-other');
    const upstreamName = `${unique('prune-up')}.example.invalid`;

    const untagged = await kong.services.create({
      name: untaggedSvc,
      host: 'upstream',
      port: 8080,
    });
    const otherTagged = await kong.services.create({
      name: otherTagSvc,
      host: 'upstream',
      port: 8080,
      tags: [tagB],
    });

    try {
      await kong.apply(
        {
          upstreams: [{ name: upstreamName }],
          targets: [
            { upstream: upstreamName, target: '10.0.2.1:8080', weight: 100 },
            { upstream: upstreamName, target: '10.0.2.2:8080', weight: 100 },
          ],
          services: [
            { name: keepSvc, host: 'upstream', port: 8080 },
            { name: dropSvc, host: 'upstream', port: 8080 },
          ],
        },
        { tag: tagA },
      );

      // Add an untagged target directly on the same upstream
      const untaggedTarget = await kong.upstreams.targets(upstreamName).create({
        target: '10.0.2.9:8080',
        weight: 100,
      });

      const pruned = await kong.apply(
        {
          upstreams: [{ name: upstreamName }],
          targets: [{ upstream: upstreamName, target: '10.0.2.1:8080', weight: 100 }],
          services: [{ name: keepSvc, host: 'upstream', port: 8080 }],
        },
        { prune: true, tag: tagA },
      );

      expect(pruned.summary).toEqual({ create: 0, update: 0, unchanged: 3, delete: 2 });
      expect(pruned.changes).toEqual(
        expect.arrayContaining([
          { type: 'services', key: dropSvc, action: 'delete' },
          { type: 'targets', key: `${upstreamName}/10.0.2.2:8080`, action: 'delete' },
        ]),
      );

      // Dropped managed entities are gone
      await expect(kong.services.find(dropSvc)).resolves.toBeUndefined();
      const remainingTargets = await kong.upstreams.targets(upstreamName).all();
      expect(remainingTargets.map((t) => t.target)).not.toContain('10.0.2.2:8080');

      // Kept, untagged, and other-tag entities are untouched
      expect(await kong.services.find(keepSvc)).toBeDefined();
      expect(await kong.services.find(untagged.id)).toBeDefined();
      expect(await kong.services.find(otherTagged.id)).toBeDefined();
      expect(remainingTargets.some((t) => t.id === untaggedTarget.id)).toBe(true);
    } finally {
      await kong.apply({}, { prune: true, tag: tagA });
      await deleteIgnoringNotFound(() => kong.services.delete(untagged.id));
      await deleteIgnoringNotFound(() => kong.services.delete(otherTagged.id));
    }
  });

  it('expands all five service URL shapes identically to what Kong stores', async () => {
    const kong = liveKong();
    const urls = [
      'http://example.com',
      'http://example.com/',
      'http://example.com/v1/api',
      'http://example.com:8080/api',
      'https://example.com',
    ];
    const createdIds: string[] = [];

    try {
      for (const url of urls) {
        const created = await kong.services.create({
          name: unique('url-check'),
          url,
        });
        createdIds.push(created.id);

        const expected = expandServiceUrl(url);
        expect({
          protocol: created.protocol,
          host: created.host,
          port: created.port,
          path: created.path,
        }).toEqual(expected);
      }
    } finally {
      for (const id of createdIds) {
        await deleteIgnoringNotFound(() => kong.services.delete(id));
      }
    }
  });

  it('documents the idempotency limit when Kong rewrites a deprecated plugin field alias', async () => {
    const kong = liveKong();
    const tag = unique('apply-limit');
    const serviceName = unique('limit-svc');
    const pluginInstance = unique('limit-otel');

    // Kong rewrites deprecated `config.endpoint` on opentelemetry into `config.traces_endpoint`
    // and omits `endpoint` from the stored config, so applying the deprecated alias reports
    // `update` on every run (using `traces_endpoint` directly is idempotent).
    const config: ApplyConfig<['opentelemetry']> = {
      services: [{ name: serviceName, host: 'upstream', port: 8080 }],
      plugins: [
        {
          name: 'opentelemetry',
          instance_name: pluginInstance,
          service: { name: serviceName },
          config: {
            endpoint: 'https://otel.example.com/v1/traces',
          },
        },
      ],
    };

    try {
      const first = await kong.apply(config, { tag });
      expect(first.summary).toEqual({ create: 2, update: 0, unchanged: 0, delete: 0 });

      const second = await kong.apply(config, { tag });
      expect(second.changes).toEqual([
        { type: 'services', key: serviceName, action: 'unchanged' },
        { type: 'plugins', key: pluginInstance, action: 'update', fields: ['config'] },
      ]);
    } finally {
      await kong.apply({}, { prune: true, tag });
    }
  });
});
