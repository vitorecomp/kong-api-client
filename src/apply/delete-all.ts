import { KongError, KongHttpError } from '../errors.js';
import type { KongResources } from '../generated/resources.js';
import type { Page } from '../pagination.js';
import type { Collection } from '../resource.js';
import type { CallOptions } from '../transport.js';

/** First-class resource collection names processed by {@link Kong.deleteAll}. */
export type DeleteAllCollection =
  | 'plugins'
  | 'oauth2Tokens'
  | 'routes'
  | 'services'
  | 'snis'
  | 'upstreams'
  | 'acls'
  | 'basicAuths'
  | 'hmacAuths'
  | 'jwts'
  | 'keyAuths'
  | 'oauth2'
  | 'consumers'
  | 'keys'
  | 'keySets'
  | 'certificates'
  | 'caCertificates'
  | 'vaults'
  | 'sessions'
  | 'acmeStorage';

/** Options required by {@link Kong.deleteAll}. */
export interface DeleteAllOptions extends CallOptions {
  /** Must be `'delete-everything'` to confirm removing every entity from Kong. */
  confirm: 'delete-everything';
}

/** Summary returned by {@link Kong.deleteAll}. */
export interface DeleteAllResult {
  /** Number of entities deleted per first-class resource collection. */
  deleted: Record<DeleteAllCollection, number>;
  /** Resource collections skipped because Kong returned `404` on list (plugin not loaded). */
  skipped: DeleteAllCollection[];
}

/**
 * Deletes every entity across all first-class top-level resources in reverse
 * dependency order (children before parents), paging until each collection is
 * empty. Skips collections whose list endpoint returns `404`.
 */
export async function runDeleteAll(
  resources: KongResources,
  options: DeleteAllOptions,
): Promise<DeleteAllResult> {
  if (!options || options.confirm !== 'delete-everything') {
    throw new KongError(
      'deleteAll() requires { confirm: "delete-everything" } to confirm deleting all entities',
    );
  }

  const orderedResources: Array<
    readonly [DeleteAllCollection, Collection<{ id: string }, unknown>]
  > = [
    ['plugins', resources.plugins],
    ['oauth2Tokens', resources.oauth2Tokens],
    ['routes', resources.routes],
    ['services', resources.services],
    ['snis', resources.snis],
    ['upstreams', resources.upstreams],
    ['acls', resources.acls],
    ['basicAuths', resources.basicAuths],
    ['hmacAuths', resources.hmacAuths],
    ['jwts', resources.jwts],
    ['keyAuths', resources.keyAuths],
    ['oauth2', resources.oauth2],
    ['consumers', resources.consumers],
    ['keys', resources.keys],
    ['keySets', resources.keySets],
    ['certificates', resources.certificates],
    ['caCertificates', resources.caCertificates],
    ['vaults', resources.vaults],
    ['sessions', resources.sessions],
    ['acmeStorage', resources.acmeStorage],
  ];

  const deleted: Record<DeleteAllCollection, number> = {
    plugins: 0,
    oauth2Tokens: 0,
    routes: 0,
    services: 0,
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
  };
  const skipped: DeleteAllCollection[] = [];
  const callOptions: CallOptions | undefined = options.signal
    ? { signal: options.signal }
    : undefined;

  for (const [name, collection] of orderedResources) {
    const deletedIds = new Set<string>();
    let count = 0;

    while (true) {
      let page: Page<{ id: string }>;
      try {
        page = await collection.list(undefined, callOptions);
      } catch (error) {
        if (error instanceof KongHttpError && error.status === 404) {
          skipped.push(name);
          break;
        }
        throw error;
      }

      if (page.data.length === 0) {
        break;
      }

      const pending = page.data.filter((item) => !deletedIds.has(item.id));
      if (pending.length === 0) {
        throw new KongError(
          `deleteAll() made no progress on "${name}": listed entities were already deleted`,
        );
      }

      for (const item of pending) {
        await collection.delete(item.id, callOptions);
        deletedIds.add(item.id);
        count += 1;
      }
    }

    deleted[name] = count;
  }

  return { deleted, skipped };
}
