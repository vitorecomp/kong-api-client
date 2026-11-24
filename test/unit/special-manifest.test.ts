import { describe, expect, it } from 'vitest';
import { PluginsApi } from '../../src/plugins.js';
import { AcmeApi } from '../../src/special/acme.js';
import { CacheApi } from '../../src/special/cache.js';
import { ClusteringApi } from '../../src/special/clustering.js';
import { ConfigApi } from '../../src/special/config.js';
import { DebugApi } from '../../src/special/debug.js';
import { SPECIAL_ENDPOINTS, type SpecialEndpointsClient } from '../../src/special/manifest.js';
import { NodeApi } from '../../src/special/node.js';
import { ProxyCacheApi } from '../../src/special/proxy-cache.js';
import { SchemasApi } from '../../src/special/schemas.js';
import { TagsApi } from '../../src/special/tags.js';
import { Transport } from '../../src/transport.js';
import { UpstreamsApi } from '../../src/upstreams.js';
import { createFakeFetch } from '../support/fake-fetch.js';

function makeSpecialClient(): {
  fake: ReturnType<typeof createFakeFetch>;
  client: SpecialEndpointsClient;
} {
  const fake = createFakeFetch();
  const transport = new Transport({
    adminUrl: 'http://localhost:8001',
    fetch: fake.fetch,
  });
  return {
    fake,
    client: {
      node: new NodeApi(transport),
      schemas: new SchemasApi(transport),
      tags: new TagsApi(transport),
      cache: new CacheApi(transport),
      config: new ConfigApi(transport),
      debug: new DebugApi(transport),
      clustering: new ClusteringApi(transport),
      acme: new AcmeApi(transport),
      proxyCache: new ProxyCacheApi(transport),
      plugins: new PluginsApi(transport),
      upstreams: new UpstreamsApi(transport),
    },
  };
}

function templateToRegex(template: string): RegExp {
  const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\\\}/g, '[^/]+');
  return new RegExp(`^${escaped}$`);
}

describe('SPECIAL_ENDPOINTS manifest', () => {
  it('invokes every special operation with one request matching its method and path template', async () => {
    expect(SPECIAL_ENDPOINTS).toHaveLength(41);

    for (const entry of SPECIAL_ENDPOINTS) {
      const { fake, client } = makeSpecialClient();
      if (entry.template === '/metrics') {
        fake.text('kong_datastore_reachable 1\n');
      } else if (entry.template === '/plugins/enabled') {
        fake.json({ enabled_plugins: [] });
      } else if (
        entry.method === 'DELETE' ||
        entry.template.startsWith('/upstreams/{}/targets/{}/')
      ) {
        fake.empty(204);
      } else {
        fake.json({});
      }

      await entry.invoke(client);

      expect(fake.requests, `${entry.method} ${entry.template}`).toHaveLength(1);
      const req = fake.requests[0]!;
      expect(req.method, `${entry.method} ${entry.template}`).toBe(entry.method);
      const pathname = new URL(req.url).pathname;
      expect(pathname, `${entry.method} ${entry.template}`).toMatch(
        templateToRegex(entry.template),
      );
    }
  });
});
