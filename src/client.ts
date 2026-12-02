import { AiApi } from './ai/index.js';
import { runApply, type ApplyConfig, type ApplyOptions, type ApplyResult } from './apply/apply.js';
import { runDeleteAll, type DeleteAllOptions, type DeleteAllResult } from './apply/delete-all.js';
import { KongResources } from './generated/resources.js';
import { PluginsApi } from './plugins.js';
import { AcmeApi } from './special/acme.js';
import { CacheApi } from './special/cache.js';
import { ClusteringApi } from './special/clustering.js';
import { ConfigApi } from './special/config.js';
import { DebugApi } from './special/debug.js';
import { NodeApi } from './special/node.js';
import { ProxyCacheApi } from './special/proxy-cache.js';
import { SchemasApi } from './special/schemas.js';
import { TagsApi } from './special/tags.js';
import { Transport, type KongOptions, type RequestOptions } from './transport.js';
import { UpstreamsApi } from './upstreams.js';

/** Client for the Kong Gateway Admin API. */
export class Kong extends KongResources {
  /** Extended `/plugins` resource adding idempotent `enable()`, exact-scope `findOnScope()`, enabled plugin listing, and legacy schema lookup. */
  override readonly plugins: PluginsApi;
  /** Extended `/upstreams` resource adding health inspection, full target history, and manual health overrides. */
  override readonly upstreams: UpstreamsApi;
  /** Node metadata, status, endpoints, timers, and metrics endpoints. */
  readonly node: NodeApi;
  /** Entity, plugin, and vault schema inspection and validation endpoints. */
  readonly schemas: SchemasApi;
  /** Tag listing and tagged entity lookup endpoints. */
  readonly tags: TagsApi;
  /** Node-level database cache inspection and invalidation endpoints. */
  readonly cache: CacheApi;
  /** Declarative configuration endpoints for DB-less Kong nodes. */
  readonly config: ConfigApi;
  /** Runtime debug and dynamic log-level endpoints. */
  readonly debug: DebugApi;
  /** Hybrid-mode Control Plane clustering endpoints. */
  readonly clustering: ClusteringApi;
  /** ACME plugin certificate management endpoints. */
  readonly acme: AcmeApi;
  /** Proxy-cache plugin inspection and purge endpoints. */
  readonly proxyCache: ProxyCacheApi;
  /** High-level AI Gateway helpers (`llmRoute`, `proxy`, prompt & transformer plugins). */
  readonly ai: AiApi;

  /**
   * Creates a new Kong Admin API client configured with the given options.
   *
   * @throws {@link KongError} If `options` is missing, `adminUrl` is empty, invalid, does not use `http:`/`https:`, or contains a username or password, or if `timeoutMs` is negative or non-finite.
   * @example
   * ```ts
   * import { Kong } from 'kong-api-client';
   *
   * const kong = new Kong({
   *   adminUrl: 'http://localhost:8001',
   *   headers: () => ({ 'Kong-Admin-Token': process.env.KONG_ADMIN_TOKEN ?? '' }),
   *   timeoutMs: 10_000,
   * });
   * ```
   */
  constructor(options: KongOptions) {
    const transport = new Transport(options);
    super(transport);
    this.plugins = new PluginsApi(transport);
    this.upstreams = new UpstreamsApi(transport);
    this.node = new NodeApi(transport);
    this.schemas = new SchemasApi(transport);
    this.tags = new TagsApi(transport);
    this.cache = new CacheApi(transport);
    this.config = new ConfigApi(transport);
    this.debug = new DebugApi(transport);
    this.clustering = new ClusteringApi(transport);
    this.acme = new AcmeApi(transport);
    this.proxyCache = new ProxyCacheApi(transport);
    this.ai = new AiApi(this.services, this.routes, this.plugins);
  }

  /**
   * Sends a low-level HTTP request to the Kong Admin API.
   * Use this escape hatch for endpoints not covered by typed resource methods.
   *
   * @throws {@link KongConnectionError} If a network, DNS, or socket error occurs before receiving a response.
   * @throws {@link KongTimeoutError} If the request exceeds `timeoutMs`.
   * @throws {@link KongError} If Kong returns a malformed JSON response.
   * @example
   * ```ts
   * const status = await kong.request<{ database: { reachable: boolean } }>({
   *   method: 'GET',
   *   path: '/status',
   * });
   * ```
   */
  request<T = unknown>(options: RequestOptions): Promise<T> {
    return this.transport.request<T>(options);
  }

  /**
   * Applies a declarative configuration to Kong idempotently in dependency order.
   *
   * @throws {@link KongApplyError} If any read, create, update, or delete step fails, or if `options.signal` is aborted. Nothing is rolled back; inspect `error.result` for completed changes and `error.cause` for the underlying error.
   * @example
   * ```ts
   * const result = await kong.apply(
   *   {
   *     services: [{ name: 'billing', url: 'http://billing.internal:8080' }],
   *     routes: [
   *       {
   *         name: 'billing-v1',
   *         service: { name: 'billing' },
   *         paths: ['/v1/billing'],
   *         protocols: ['http', 'https'],
   *       },
   *     ],
   *   },
   *   { dryRun: true, prune: true, tag: 'managed-by:billing' },
   * );
   * ```
   */
  apply<const P extends readonly string[] = string[]>(
    config: ApplyConfig<P>,
    options?: ApplyOptions,
  ): Promise<ApplyResult> {
    return runApply(this, config, options);
  }

  /**
   * Deletes **every entity** across all 20 first-class Kong resource collections
   * regardless of tags, in reverse dependency order.
   *
   * **Warning:** Intended for **test setups and disposable environments only** —
   * never run this against a shared or production gateway.
   *
   * Collections whose list endpoint returns `404` (plugin not loaded) are skipped
   * and listed in `skipped`. Requires `{ confirm: 'delete-everything' }`.
   *
   * @throws {@link KongError} If `options.confirm` is not `'delete-everything'` or if deleting entities in a collection makes no progress.
   * @throws {@link KongConnectionError} If a network, DNS, or socket error occurs.
   * @throws {@link KongTimeoutError} If a request exceeds `timeoutMs`.
   * @example
   * ```ts
   * const { deleted, skipped } = await kong.deleteAll({
   *   confirm: 'delete-everything',
   * });
   * console.log(deleted.services, skipped);
   * ```
   */
  deleteAll(options: DeleteAllOptions): Promise<DeleteAllResult> {
    return runDeleteAll(this, options);
  }
}
