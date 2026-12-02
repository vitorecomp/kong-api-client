import { KongApplyError, KongHttpError } from '../errors.js';
import type {
  CaCertificate,
  CaCertificateInput,
  Certificate,
  CertificateInput,
  Consumer,
  ConsumerInput,
  Plugin,
  PluginInput,
  Route,
  RouteInput,
  Service,
  ServiceInput,
  Sni,
  SniInput,
  Target,
  TargetInput,
  Upstream,
  UpstreamInput,
  Vault,
  VaultInput,
} from '../generated/entities.js';
import { MAP_FIELDS, SET_FIELDS } from '../generated/meta.js';
import type { KongResources, NestedInput } from '../generated/resources.js';
import type { PluginsApi } from '../plugins.js';
import type { Collection, Patch } from '../resource.js';
import type { CallOptions } from '../transport.js';
import { UNRESOLVED_REF, buildCreateTags, diffEntity, type ResolvedRefValue } from './diff.js';
import { normalizeTargetAddress } from './target.js';
import { expandServiceInput } from './url.js';

const DEFAULT_MANAGED_TAG = 'managed-by:kong-api-client';

/** Declarative configuration accepted by {@link Kong.apply}. */
export interface ApplyConfig<P extends readonly string[] = string[]> {
  /** TLS certificates keyed by UUID `id`. */
  certificates?: Array<
    CertificateInput & {
      /** Caller-supplied certificate UUID used to match the entity. */
      id: string;
    }
  >;
  /** CA certificates keyed by UUID `id`. */
  ca_certificates?: Array<
    CaCertificateInput & {
      /** Caller-supplied CA certificate UUID used to match the entity. */
      id: string;
    }
  >;
  /** SNI hostnames keyed by `name`. */
  snis?: Array<
    SniInput & {
      /** Unique SNI hostname used to match the entity. */
      name: string;
    }
  >;
  /** Vaults keyed by `prefix`. */
  vaults?: Array<
    VaultInput & {
      /** Unique vault prefix used to match the entity. */
      prefix: string;
    }
  >;
  /** Upstreams keyed by `name`. */
  upstreams?: Array<
    UpstreamInput & {
      /** Unique upstream name used to match the entity. */
      name: string;
    }
  >;
  /** Upstream targets keyed by `<upstream>/<target>`. */
  targets?: Array<
    Omit<TargetInput, 'upstream'> & {
      /** Name or ID of the parent upstream. */
      upstream: string;
      /** Target address (`host[:port]`), normalized when matching and diffing. */
      target: string;
    }
  >;
  /** Services keyed by `name`. */
  services?: Array<
    ServiceInput & {
      /** Unique service name used to match the entity. */
      name: string;
    }
  >;
  /** Routes keyed by `name`. */
  routes?: Array<
    RouteInput & {
      /** Unique route name used to match the entity. */
      name: string;
    }
  >;
  /** Consumers keyed by `username`. */
  consumers?: Array<
    ConsumerInput & {
      /** Unique consumer username used to match the entity. */
      username: string;
    }
  >;
  /** Plugins keyed by `instance_name`, with `config` typed (and required for {@link RequiredConfigPluginName}) from each plugin `name`. */
  plugins?: {
    [I in keyof P]: PluginInput<P[I]> & {
      /** Unique plugin instance name used to match the entity. */
      instance_name: string;
    };
  };
}

/** Options controlling {@link Kong.apply}. */
export interface ApplyOptions extends CallOptions {
  /** When `true`, read and compare only without sending any write requests. Planned `prune` deletes match the real run. */
  dryRun?: boolean;
  /** When `true`, delete managed entities carrying `tag` that are absent from the config (Kong cascades dependent entities). */
  prune?: boolean;
  /** Managed tag attached to every created or updated entity. Default `'managed-by:kong-api-client'`. */
  tag?: string;
}

/** One entity-level outcome recorded by {@link Kong.apply}. */
export interface ApplyChange {
  /** Resource collection name from {@link ApplyConfig}. */
  type: keyof ApplyConfig;
  /** Entity key (`<upstream>/<target>` for targets). */
  key: string;
  /** Action performed (or planned during a dry run). */
  action: 'create' | 'update' | 'unchanged' | 'delete';
  /** Top-level fields that differed when `action` is `'update'`. */
  fields?: string[];
}

/** Summary returned by {@link Kong.apply}. */
export interface ApplyResult {
  /** Ordered list of changes applied (or planned when `dryRun` is `true`). */
  changes: ApplyChange[];
  /** Counts of each action type across `changes`. */
  summary: {
    /** Number of entities created. */
    create: number;
    /** Number of entities updated. */
    update: number;
    /** Number of entities already matching the config. */
    unchanged: number;
    /** Number of managed entities deleted by `prune`. */
    delete: number;
  };
  /** Whether the run was executed in dry-run mode. */
  dryRun: boolean;
}

type RefResource = 'services' | 'routes' | 'consumers';
type PendingResource = RefResource | 'upstreams';
type StandardResourceType = Exclude<keyof ApplyConfig, 'targets'>;
type ApplyFailureAction = KongApplyError['failed']['action'];
type ApplyResources = KongResources & { readonly plugins: PluginsApi };
interface TaggedEntity {
  id: string;
  tags: string[] | null;
}
interface TaggedInput {
  tags?: string[] | null;
}

interface NormalizedApplyConfig {
  certificates?: ApplyConfig['certificates'];
  ca_certificates?: ApplyConfig['ca_certificates'];
  snis?: ApplyConfig['snis'];
  vaults?: ApplyConfig['vaults'];
  upstreams?: ApplyConfig['upstreams'];
  targets?: ApplyConfig['targets'];
  services?: ApplyConfig['services'];
  routes?: ApplyConfig['routes'];
  consumers?: ApplyConfig['consumers'];
  plugins?: Array<PluginInput & { instance_name: string }> | undefined;
}

interface StandardResourceModels {
  certificates: {
    entity: Certificate;
    input: CertificateInput;
    item: CertificateInput & { id: string };
  };
  ca_certificates: {
    entity: CaCertificate;
    input: CaCertificateInput;
    item: CaCertificateInput & { id: string };
  };
  snis: {
    entity: Sni;
    input: SniInput;
    item: SniInput & { name: string };
  };
  vaults: {
    entity: Vault;
    input: VaultInput;
    item: VaultInput & { prefix: string };
  };
  upstreams: {
    entity: Upstream;
    input: UpstreamInput;
    item: UpstreamInput & { name: string };
  };
  services: {
    entity: Service;
    input: ServiceInput;
    item: ServiceInput & { name: string };
  };
  routes: {
    entity: Route;
    input: RouteInput;
    item: RouteInput & { name: string };
  };
  consumers: {
    entity: Consumer;
    input: ConsumerInput;
    item: ConsumerInput & { username: string };
  };
  plugins: {
    entity: Plugin;
    input: PluginInput;
    item: PluginInput & { instance_name: string };
  };
}

interface ResourceSpec {
  readonly type: keyof ApplyConfig;
  apply(state: ApplyState): Promise<void>;
  prune(state: ApplyState): Promise<void>;
}

interface StandardResourceDescriptor<K extends StandardResourceType> {
  readonly type: K;
  readonly keyField: keyof StandardResourceModels[K]['entity'] &
    keyof StandardResourceModels[K]['item'] &
    string;
  readonly collection: (
    resources: ApplyResources,
  ) => Collection<StandardResourceModels[K]['entity'], StandardResourceModels[K]['input']>;
  readonly items: (
    config: NormalizedApplyConfig,
  ) => ReadonlyArray<StandardResourceModels[K]['item']> | undefined;
  readonly refKind?: RefResource;
  readonly trackPending?: PendingResource;
  readonly prepare?: (
    item: StandardResourceModels[K]['item'],
  ) => StandardResourceModels[K]['input'];
  readonly refFields?: ReadonlyArray<readonly [string, RefResource]>;
  readonly findAdopted?: (
    state: ApplyState,
    item: StandardResourceModels[K]['item'],
    resolvedRefs: Readonly<Record<string, ResolvedRefValue>>,
  ) => Promise<StandardResourceModels[K]['entity'] | undefined>;
  readonly getPluginName?: (item: StandardResourceModels[K]['item']) => string;
}

/** Shared mutable and configuration state for a single {@link runApply} execution. */
class ApplyState {
  readonly resources: ApplyResources;
  readonly config: NormalizedApplyConfig;
  readonly dryRun: boolean;
  readonly prune: boolean;
  readonly managedTag: string;
  readonly callOptions: CallOptions | undefined;
  readonly setFieldsMap: Readonly<Record<string, readonly string[]>>;
  readonly mapFieldsMap: Readonly<Record<string, readonly string[]>>;
  readonly changes: ApplyChange[] = [];
  readonly knownIds: Record<RefResource, Map<string, string>> = {
    services: new Map(),
    routes: new Map(),
    consumers: new Map(),
  };
  readonly lookupMisses: Record<RefResource, Set<string>> = {
    services: new Set(),
    routes: new Set(),
    consumers: new Set(),
  };
  readonly pendingCreates: Record<PendingResource, Set<string>> = {
    services: new Set(),
    routes: new Set(),
    consumers: new Set(),
    upstreams: new Set(),
  };
  private readonly adoptedIds = new Map<keyof ApplyConfig, Set<string>>();

  constructor(
    resources: ApplyResources,
    config: NormalizedApplyConfig,
    options: ApplyOptions,
    setFieldsMap: Readonly<Record<string, readonly string[]>>,
    mapFieldsMap: Readonly<Record<string, readonly string[]>>,
  ) {
    this.resources = resources;
    this.config = config;
    this.dryRun = options.dryRun ?? false;
    this.prune = options.prune ?? false;
    this.managedTag = options.tag ?? DEFAULT_MANAGED_TAG;
    this.callOptions = options.signal ? { signal: options.signal } : undefined;
    this.setFieldsMap = setFieldsMap;
    this.mapFieldsMap = mapFieldsMap;
  }

  markAdopted(type: keyof ApplyConfig, id: string): void {
    let ids = this.adoptedIds.get(type);
    if (!ids) {
      ids = new Set();
      this.adoptedIds.set(type, ids);
    }
    ids.add(id);
  }

  isAdopted(type: keyof ApplyConfig, id: string): boolean {
    return this.adoptedIds.get(type)?.has(id) ?? false;
  }

  buildResult(): ApplyResult {
    const summary = { create: 0, update: 0, unchanged: 0, delete: 0 };
    for (const change of this.changes) {
      summary[change.action] += 1;
    }
    return { changes: [...this.changes], summary, dryRun: this.dryRun };
  }

  async runStep<T>(
    type: keyof ApplyConfig,
    key: string,
    action: ApplyFailureAction,
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw new KongApplyError({ type, key, action }, this.buildResult(), error);
    }
  }
}

function getMetadataPaths(
  metadataMap: Readonly<Record<string, readonly string[]>>,
  entityKey: string,
  pluginName?: string,
): readonly string[] {
  const base = metadataMap[entityKey] ?? [];
  if (!pluginName) {
    return base;
  }
  const pluginPaths = metadataMap[`plugin:${pluginName}`];
  if (!pluginPaths || pluginPaths.length === 0) {
    return base;
  }
  return [...base, ...pluginPaths];
}

function isPlainObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStringKey(record: object, field: string): string {
  const value: unknown = Reflect.get(record, field);
  if (typeof value === 'string') {
    return value;
  }
  const id: unknown = Reflect.get(record, 'id');
  return typeof id === 'string' ? id : '';
}

/** Returns a copy of `desired` with `tags` replaced by the managed tag list. */
function withManagedTags<I extends TaggedInput>(desired: I, managedTag: string): I {
  return {
    ...desired,
    tags: buildCreateTags(desired.tags, managedTag),
  };
}

/**
 * Narrows a dynamic top-level diff patch to `Patch<I>`. TypeScript cannot
 * preserve key-to-value correlation across `Object.entries`, though every key
 * and value comes directly from `desired: I` or the computed `tags: string[]`.
 */
function toTypedPatch<I extends TaggedInput>(patch: Record<string, unknown>): Patch<I> {
  return patch as Patch<I>;
}

function normalizePluginInput<N extends string>(
  plugin: PluginInput<N> & { instance_name: string },
): PluginInput & { instance_name: string } {
  const wide: Omit<PluginInput, 'config'> & {
    instance_name: string;
    config?: object | null;
  } = plugin;
  const { config, ...rest } = wide;
  if (config === undefined) {
    return rest;
  }
  return {
    ...rest,
    config: config === null ? null : Object.fromEntries(Object.entries(config)),
  };
}

function normalizeApplyConfig<P extends readonly string[]>(
  config: ApplyConfig<P>,
): NormalizedApplyConfig {
  return {
    ...config,
    plugins: config.plugins?.map((plugin) => normalizePluginInput(plugin)),
  };
}

async function resolveReference(
  state: ApplyState,
  kind: RefResource,
  refValue: unknown,
): Promise<ResolvedRefValue> {
  if (refValue === null) {
    return null;
  }
  if (!isPlainObject(refValue)) {
    return UNRESOLVED_REF;
  }
  const directId: unknown = Reflect.get(refValue, 'id');
  if (typeof directId === 'string') {
    return directId;
  }
  const rawLookup: unknown =
    kind === 'consumers' ? Reflect.get(refValue, 'username') : Reflect.get(refValue, 'name');
  if (typeof rawLookup !== 'string' || rawLookup.length === 0) {
    return UNRESOLVED_REF;
  }
  const cached = state.knownIds[kind].get(rawLookup);
  if (cached !== undefined) {
    return cached;
  }
  if (state.pendingCreates[kind].has(rawLookup) || state.lookupMisses[kind].has(rawLookup)) {
    return UNRESOLVED_REF;
  }

  const found =
    kind === 'services'
      ? await state.resources.services.find(rawLookup, state.callOptions)
      : kind === 'routes'
        ? await state.resources.routes.find(rawLookup, state.callOptions)
        : await state.resources.consumers.find(rawLookup, state.callOptions);
  if (found) {
    state.knownIds[kind].set(rawLookup, found.id);
    return found.id;
  }
  state.lookupMisses[kind].add(rawLookup);
  return UNRESOLVED_REF;
}

async function resolveRefFields(
  state: ApplyState,
  refFields: ReadonlyArray<readonly [string, RefResource]>,
  desired: object,
): Promise<Record<string, ResolvedRefValue>> {
  const refs: Record<string, ResolvedRefValue> = {};
  for (const [fieldName, kind] of refFields) {
    const value: unknown = Reflect.get(desired, fieldName);
    if (value !== undefined) {
      refs[fieldName] = await resolveReference(state, kind, value);
    }
  }
  return refs;
}

async function findAdoptedPlugin(
  state: ApplyState,
  item: PluginInput & { instance_name: string },
  refs: Readonly<Record<string, ResolvedRefValue>>,
): Promise<Plugin | undefined> {
  const scopeService = refs.service ?? null;
  const scopeRoute = refs.route ?? null;
  const scopeConsumer = refs.consumer ?? null;
  if (
    scopeService === UNRESOLVED_REF ||
    scopeRoute === UNRESOLVED_REF ||
    scopeConsumer === UNRESOLVED_REF
  ) {
    return undefined;
  }
  try {
    return await state.resources.plugins.findOnScope(
      item.name,
      { service: scopeService, route: scopeRoute, consumer: scopeConsumer },
      state.callOptions,
    );
  } catch (error) {
    if (error instanceof KongHttpError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
}

async function reconcileExistingEntity(params: {
  state: ApplyState;
  type: keyof ApplyConfig;
  key: string;
  desired: object;
  existing: TaggedEntity;
  pluginName?: string | undefined;
  resolvedRefs?: Readonly<Record<string, ResolvedRefValue>> | undefined;
  performUpdate: (patch: Record<string, unknown>) => Promise<void>;
}): Promise<void> {
  const { state, type, key, desired, existing, pluginName, resolvedRefs, performUpdate } = params;
  const diff = diffEntity(desired, existing, {
    setFields: getMetadataPaths(state.setFieldsMap, type, pluginName),
    mapFields: getMetadataPaths(state.mapFieldsMap, type, pluginName),
    managedTag: state.managedTag,
    resolvedRefs,
  });

  if (diff.fields.length === 0) {
    state.changes.push({ type, key, action: 'unchanged' });
    return;
  }

  if (!state.dryRun) {
    await state.runStep(type, key, 'update', () => performUpdate(diff.patch));
  }
  state.changes.push({ type, key, action: 'update', fields: diff.fields });
}

async function pruneManagedList<E extends TaggedEntity>(params: {
  state: ApplyState;
  type: keyof ApplyConfig;
  managed: readonly E[];
  isDesired: (entity: E) => boolean;
  getChangeKey: (entity: E) => string;
  deleteEntity: (id: string) => Promise<void>;
}): Promise<void> {
  const { state, type, managed, isDesired, getChangeKey, deleteEntity } = params;
  for (const entity of managed) {
    if (!Array.isArray(entity.tags) || !entity.tags.includes(state.managedTag)) {
      continue;
    }
    if (state.isAdopted(type, entity.id) || isDesired(entity)) {
      continue;
    }
    const key = getChangeKey(entity);
    if (!state.dryRun) {
      await state.runStep(type, key, 'delete', () => deleteEntity(entity.id));
    }
    state.changes.push({ type, key, action: 'delete' });
  }
}

async function applyStandardResource<K extends StandardResourceType>(
  state: ApplyState,
  descriptor: StandardResourceDescriptor<K>,
): Promise<void> {
  type Input = StandardResourceModels[K]['input'];
  const items = descriptor.items(state.config);
  if (!items || items.length === 0) {
    return;
  }
  const collection = descriptor.collection(state.resources);

  for (const item of items) {
    const key = readStringKey(item, descriptor.keyField);
    const desired: Input = descriptor.prepare ? descriptor.prepare(item) : { ...item };

    let existing = await state.runStep(descriptor.type, key, 'read', () =>
      collection.find(key, state.callOptions),
    );
    let adopted = false;
    let resolvedRefs: Record<string, ResolvedRefValue> | undefined;

    if (!existing && descriptor.findAdopted && descriptor.refFields) {
      const refFields = descriptor.refFields;
      const findAdopted = descriptor.findAdopted;
      resolvedRefs = await state.runStep(descriptor.type, key, 'read', () =>
        resolveRefFields(state, refFields, desired),
      );
      const refs = resolvedRefs;
      const foundByScope = await state.runStep(descriptor.type, key, 'read', () =>
        findAdopted(state, item, refs),
      );
      if (foundByScope) {
        existing = foundByScope;
        adopted = true;
        state.markAdopted(descriptor.type, foundByScope.id);
      }
    }

    if (!existing) {
      const createPayload = withManagedTags(desired, state.managedTag);
      if (!state.dryRun) {
        const created = await state.runStep(descriptor.type, key, 'create', () =>
          collection.upsert(key, createPayload, state.callOptions),
        );
        if (descriptor.refKind) {
          state.knownIds[descriptor.refKind].set(key, created.id);
        }
      } else if (descriptor.trackPending) {
        state.pendingCreates[descriptor.trackPending].add(key);
      }
      state.changes.push({ type: descriptor.type, key, action: 'create' });
      continue;
    }

    if (descriptor.refKind) {
      state.knownIds[descriptor.refKind].set(key, existing.id);
    }

    if (descriptor.refFields && resolvedRefs === undefined) {
      const refFields = descriptor.refFields;
      resolvedRefs = await state.runStep(descriptor.type, key, 'read', () =>
        resolveRefFields(state, refFields, desired),
      );
    }

    const updateKey = adopted ? existing.id : key;
    await reconcileExistingEntity({
      state,
      type: descriptor.type,
      key,
      desired,
      existing,
      pluginName: descriptor.getPluginName ? descriptor.getPluginName(item) : undefined,
      resolvedRefs,
      performUpdate: async (patch) => {
        await collection.update(updateKey, toTypedPatch<Input>(patch), state.callOptions);
      },
    });
  }
}

async function pruneStandardResource<K extends StandardResourceType>(
  state: ApplyState,
  descriptor: StandardResourceDescriptor<K>,
): Promise<void> {
  const collection = descriptor.collection(state.resources);
  const desiredKeys = new Set(
    (descriptor.items(state.config) ?? []).map((item) => readStringKey(item, descriptor.keyField)),
  );
  const managed = await state.runStep(descriptor.type, '*', 'read', () =>
    collection.all({ tags: [state.managedTag] }, state.callOptions),
  );
  await pruneManagedList({
    state,
    type: descriptor.type,
    managed,
    isDesired: (entity) => desiredKeys.has(readStringKey(entity, descriptor.keyField)),
    getChangeKey: (entity) => readStringKey(entity, descriptor.keyField),
    deleteEntity: (id) => collection.delete(id, state.callOptions),
  });
}

function defineStandardResource<K extends StandardResourceType>(
  descriptor: StandardResourceDescriptor<K>,
): ResourceSpec {
  return {
    type: descriptor.type,
    apply: (state) => applyStandardResource(state, descriptor),
    prune: (state) => pruneStandardResource(state, descriptor),
  };
}

async function fetchUpstreamTargets(
  state: ApplyState,
  upstreamName: string,
  tag?: string,
): Promise<Target[]> {
  const targetCollection = state.resources.upstreams.targets(upstreamName);
  try {
    return await targetCollection.all(tag ? { tags: [tag] } : undefined, state.callOptions);
  } catch (error) {
    if (state.dryRun && error instanceof KongHttpError && error.status === 404) {
      return [];
    }
    throw error;
  }
}

async function applyTargets(state: ApplyState): Promise<void> {
  const items = state.config.targets;
  if (!items || items.length === 0) {
    return;
  }

  const targetsByUpstream = new Map<string, Target[]>();

  for (const item of items) {
    const { upstream, ...rest } = item;
    const changeKey = `${upstream}/${item.target}`;
    const normalizedTarget = normalizeTargetAddress(item.target);

    let existingList = targetsByUpstream.get(upstream);
    if (existingList === undefined) {
      if (state.pendingCreates.upstreams.has(upstream)) {
        existingList = [];
      } else {
        existingList = await state.runStep('targets', changeKey, 'read', () =>
          fetchUpstreamTargets(state, upstream),
        );
      }
      targetsByUpstream.set(upstream, existingList);
    }

    const existing = existingList.find(
      (t) => normalizeTargetAddress(t.target) === normalizedTarget,
    );
    if (!existing) {
      const createPayload: NestedInput<TargetInput, 'upstream'> = withManagedTags(
        rest,
        state.managedTag,
      );
      if (!state.dryRun) {
        const created = await state.runStep('targets', changeKey, 'create', () =>
          state.resources.upstreams.targets(upstream).create(createPayload, state.callOptions),
        );
        existingList.push(created);
      }
      state.changes.push({ type: 'targets', key: changeKey, action: 'create' });
      continue;
    }

    const desiredForDiff: NestedInput<TargetInput, 'upstream'> = {
      ...rest,
      target: normalizedTarget,
    };
    await reconcileExistingEntity({
      state,
      type: 'targets',
      key: changeKey,
      desired: desiredForDiff,
      existing,
      performUpdate: async (patch) => {
        const typedPatch = toTypedPatch<NestedInput<TargetInput, 'upstream'>>(patch);
        const updated = await state.resources.upstreams
          .targets(upstream)
          .update(existing.id, typedPatch, state.callOptions);
        const idx = existingList.indexOf(existing);
        if (idx !== -1) {
          existingList[idx] = updated;
        }
      },
    });
  }
}

interface UpstreamPruneGroup {
  readonly firstRef: string;
  readonly managed: Target[];
  readonly desired: Set<string>;
}

function readUpstreamId(target: Target): string | undefined {
  const upstream: unknown = Reflect.get(target, 'upstream');
  if (!isPlainObject(upstream)) {
    return undefined;
  }
  const id: unknown = Reflect.get(upstream, 'id');
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

async function pruneTargets(state: ApplyState): Promise<void> {
  const namedUpstreams = new Set<string>([
    ...(state.config.upstreams ?? []).map((u) => u.name),
    ...(state.config.targets ?? []).map((t) => t.upstream),
  ]);
  const desiredTargetsByRef = new Map<string, Set<string>>();
  for (const t of state.config.targets ?? []) {
    let set = desiredTargetsByRef.get(t.upstream);
    if (!set) {
      set = new Set();
      desiredTargetsByRef.set(t.upstream, set);
    }
    set.add(normalizeTargetAddress(t.target));
  }

  const groups = new Map<string, UpstreamPruneGroup>();
  for (const upstreamRef of namedUpstreams) {
    if (state.pendingCreates.upstreams.has(upstreamRef)) {
      continue;
    }
    const managedTargets = await state.runStep('targets', `${upstreamRef}/*`, 'read', () =>
      fetchUpstreamTargets(state, upstreamRef, state.managedTag),
    );
    if (managedTargets.length === 0) {
      continue;
    }
    let reportedId: string | undefined;
    for (const target of managedTargets) {
      reportedId = readUpstreamId(target);
      if (reportedId !== undefined) {
        break;
      }
    }
    const groupKey = reportedId !== undefined ? `id:${reportedId}` : `ref:${upstreamRef}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { firstRef: upstreamRef, managed: managedTargets, desired: new Set() };
      groups.set(groupKey, group);
    }
    const desiredForRef = desiredTargetsByRef.get(upstreamRef);
    if (desiredForRef) {
      for (const addr of desiredForRef) {
        group.desired.add(addr);
      }
    }
  }

  for (const group of groups.values()) {
    await pruneManagedList({
      state,
      type: 'targets',
      managed: group.managed,
      isDesired: (target) => group.desired.has(normalizeTargetAddress(target.target)),
      getChangeKey: (target) => `${group.firstRef}/${target.target}`,
      deleteEntity: (id) =>
        state.resources.upstreams.targets(group.firstRef).delete(id, state.callOptions),
    });
  }
}

const APPLY_RESOURCES: readonly ResourceSpec[] = [
  defineStandardResource({
    type: 'certificates',
    keyField: 'id',
    collection: (r) => r.certificates,
    items: (c) => c.certificates,
  }),
  defineStandardResource({
    type: 'ca_certificates',
    keyField: 'id',
    collection: (r) => r.caCertificates,
    items: (c) => c.ca_certificates,
  }),
  defineStandardResource({
    type: 'snis',
    keyField: 'name',
    collection: (r) => r.snis,
    items: (c) => c.snis,
  }),
  defineStandardResource({
    type: 'vaults',
    keyField: 'prefix',
    collection: (r) => r.vaults,
    items: (c) => c.vaults,
  }),
  defineStandardResource({
    type: 'upstreams',
    keyField: 'name',
    collection: (r) => r.upstreams,
    items: (c) => c.upstreams,
    trackPending: 'upstreams',
  }),
  {
    type: 'targets',
    apply: applyTargets,
    prune: pruneTargets,
  },
  defineStandardResource({
    type: 'services',
    keyField: 'name',
    collection: (r) => r.services,
    items: (c) => c.services,
    refKind: 'services',
    trackPending: 'services',
    prepare: expandServiceInput,
  }),
  defineStandardResource({
    type: 'routes',
    keyField: 'name',
    collection: (r) => r.routes,
    items: (c) => c.routes,
    refKind: 'routes',
    trackPending: 'routes',
    refFields: [['service', 'services']],
  }),
  defineStandardResource({
    type: 'consumers',
    keyField: 'username',
    collection: (r) => r.consumers,
    items: (c) => c.consumers,
    refKind: 'consumers',
    trackPending: 'consumers',
  }),
  defineStandardResource({
    type: 'plugins',
    keyField: 'instance_name',
    collection: (r) => r.plugins,
    items: (c) => c.plugins,
    refFields: [
      ['service', 'services'],
      ['route', 'routes'],
      ['consumer', 'consumers'],
    ],
    findAdopted: findAdoptedPlugin,
    getPluginName: (item) => item.name,
  }),
];

/**
 * Applies a declarative configuration to Kong in dependency order.
 * Accepts optional `setFieldsMap` and `mapFieldsMap` metadata maps (defaulting
 * to generated `SET_FIELDS` and `MAP_FIELDS`) so callers and tests can supply
 * schema metadata explicitly.
 */
export async function runApply<const P extends readonly string[] = string[]>(
  resources: ApplyResources,
  config: ApplyConfig<P>,
  options: ApplyOptions = {},
  setFieldsMap: Readonly<Record<string, readonly string[]>> = SET_FIELDS,
  mapFieldsMap: Readonly<Record<string, readonly string[]>> = MAP_FIELDS,
): Promise<ApplyResult> {
  const state = new ApplyState(
    resources,
    normalizeApplyConfig(config),
    options,
    setFieldsMap,
    mapFieldsMap,
  );

  for (const resource of APPLY_RESOURCES) {
    await resource.apply(state);
  }

  if (state.prune) {
    for (const resource of [...APPLY_RESOURCES].reverse()) {
      await resource.prune(state);
    }
  }

  return state.buildResult();
}
