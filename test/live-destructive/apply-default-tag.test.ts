import { describe, expect, it } from 'vitest';
import { deleteIgnoringNotFound } from '../support/crud.js';
import { liveKong, unique } from '../support/live.js';

const DEFAULT_MANAGED_TAG = 'managed-by:kong-api-client';

describe('Kong.apply with default managed tag (destructive live test)', () => {
  const kong = liveKong();

  it('applies, re-applies idempotently, and prunes using the default managed tag without touching untagged entities', async () => {
    const keepServiceName = unique('def-tag-keep');
    const pruneServiceName = unique('def-tag-prune');
    const pruneRouteName = unique('def-tag-route');
    const unmanagedServiceName = unique('def-tag-unmanaged');
    let unmanagedServiceId: string | undefined;

    try {
      // Clear any pre-existing entities carrying the gateway-wide default tag.
      await kong.apply({}, { prune: true });

      const unmanaged = await kong.services.create({
        name: unmanagedServiceName,
        host: 'upstream',
        port: 8080,
      });
      unmanagedServiceId = unmanaged.id;

      const initialConfig = {
        services: [
          { name: keepServiceName, host: 'upstream', port: 8080 },
          { name: pruneServiceName, host: 'upstream', port: 8080 },
        ],
        routes: [
          {
            name: pruneRouteName,
            service: { name: pruneServiceName },
            paths: [`/${unique('def-tag-path')}`],
            protocols: ['http', 'https'] as Array<'http' | 'https'>,
          },
        ],
      };

      const created = await kong.apply(initialConfig);
      expect(created.summary).toEqual({ create: 3, update: 0, unchanged: 0, delete: 0 });

      const fetchedKeep = await kong.services.get(keepServiceName);
      expect(fetchedKeep.tags).toContain(DEFAULT_MANAGED_TAG);
      const fetchedPruneSvc = await kong.services.get(pruneServiceName);
      expect(fetchedPruneSvc.tags).toContain(DEFAULT_MANAGED_TAG);
      const fetchedPruneRoute = await kong.routes.get(pruneRouteName);
      expect(fetchedPruneRoute.tags).toContain(DEFAULT_MANAGED_TAG);

      const second = await kong.apply(initialConfig);
      expect(second.summary).toEqual({ create: 0, update: 0, unchanged: 3, delete: 0 });

      const pruned = await kong.apply(
        {
          services: [{ name: keepServiceName, host: 'upstream', port: 8080 }],
        },
        { prune: true },
      );
      expect(pruned.summary).toEqual({ create: 0, update: 0, unchanged: 1, delete: 2 });
      expect(pruned.changes).toEqual([
        { type: 'services', key: keepServiceName, action: 'unchanged' },
        { type: 'routes', key: pruneRouteName, action: 'delete' },
        { type: 'services', key: pruneServiceName, action: 'delete' },
      ]);

      await expect(kong.routes.find(pruneRouteName)).resolves.toBeUndefined();
      await expect(kong.services.find(pruneServiceName)).resolves.toBeUndefined();
      expect(await kong.services.find(keepServiceName)).toBeDefined();
      expect(await kong.services.find(unmanagedServiceName)).toBeDefined();
    } finally {
      await kong.apply({}, { prune: true });
      if (unmanagedServiceId) {
        await deleteIgnoringNotFound(() => kong.services.delete(unmanagedServiceId!));
      }
    }
  });
});
