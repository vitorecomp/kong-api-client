import { KongApplyError, KongHttpError } from '../errors.js';
import type {
  CaCertificateInput,
  CertificateInput,
  ConsumerInput,
  Plugin,
  PluginInput,
  RouteInput,
  ServiceInput,
  SniInput,
  Target,
  TargetInput,
  UpstreamInput,
  VaultInput,
} from '../generated/entities.js';
import { SET_FIELDS } from '../generated/meta.js';
import type { KongResources } from '../generated/resources.js';
import type { Collection } from '../resource.js';
import { UNRESOLVED_REF, buildCreateTags, diffEntity, type ResolvedRefValue } from './diff.js';
import { expandServiceInput } from './url.js';

const DEFAULT_MANAGED_TAG = 'managed-by:kong-api-client';

interface PluginScopeIds {
  service?: string | null;
  route?: string | null;
  consumer?: string | null;
}

/** Finds an existing plugin matching `name` and exact scope IDs (route, service, consumer, or global). */
async function findPluginOnScope(
  resources: KongResources,
  name: string,
  scope: PluginScopeIds,
): Promise<Plugin | undefined> {
  const serviceId = scope.service ?? null;
  const routeId = scope.route ?? null;
  const consumerId = scope.consumer ?? null;

  const collection =
    routeId !== null
      ? resources.routes.plugins(routeId)
      : serviceId !== null
        ? resources.services.plugins(serviceId)
        : consumerId !== null
          ? resources.consumers.plugins(consumerId)
          : resources.plugins;

  try {
    for await (const plugin of collection.iterate()) {
      if (
        plugin.name === name &&
        (plugin.service?.id ?? null) === serviceId &&
        (plugin.route?.id ?? null) === routeId &&
        (plugin.consumer?.id ?? null) === consumerId
      ) {
        return plugin;
      }
    }
  } catch (error) {
    if (error instanceof KongHttpError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
  return undefined;
}

/** Declarative configuration accepted by {@link Kong.apply}. */
export interface ApplyConfig<P extends readonly string[] = string[]> {
  /** TLS certificates keyed by UUID `id`. */
  certificates?: Array<CertificateInput & { id: string }>;
  /** CA certificates keyed by UUID `id`. */
  ca_certificates?: Array<CaCertificateInput & { id: string }>;
  /** SNI hostnames keyed by `name`. */
  snis?: Array<SniInput & { name: string }>;
  /** Vaults keyed by `prefix`. */
  vaults?: Array<VaultInput & { prefix: string }>;
  /** Upstreams keyed by `name`. */
  upstreams?: Array<UpstreamInput & { name: string }>;
  /** Upstream targets keyed by `<upstream>/<target>`. */
  targets?: Array<Omit<TargetInput, 'upstream'> & { upstream: string; target: string }>;
  /** Services keyed by `name`. */
  services?: Array<ServiceInput & { name: string }>;
  /** Routes keyed by `name`. */
  routes?: Array<RouteInput & { name: string }>;
  /** Consumers keyed by `username`. */
  consumers?: Array<ConsumerInput & { username: string }>;
  /** Plugins keyed by `instance_name`, with `config` typed from each plugin `name`. */
  plugins?: { [I in keyof P]: PluginInput<P[I]> & { instance_name: string } };
}

/** Options controlling {@link Kong.apply}. */
export interface ApplyOptions {
  /** When `true`, read and compare only without sending any write requests. */
  dryRun?: boolean;
  /** When `true`, delete managed entities carrying `tag` that are absent from the config. */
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
type StandardResourceType = Exclude<keyof ApplyConfig, 'targets'>;
type TaggedEntity = { id: string; tags: string[] | null };

function buildResult(changes: ApplyChange[], dryRun: boolean): ApplyResult {
  const summary = { create: 0, update: 0, unchanged: 0, delete: 0 };
  for (const change of changes) {
    summary[change.action] += 1;
  }
  return { changes: [...changes], summary, dryRun };
}

function getSetFieldsForEntity(
  setFieldsMap: Readonly<Record<string, readonly string[]>>,
  entityKey: string,
  pluginName?: string,
): readonly string[] {
  const base = setFieldsMap[entityKey] ?? [];
  if (!pluginName) {
    return base;
  }
  const pluginSets = setFieldsMap[`plugin:${pluginName}`];
  if (!pluginSets || pluginSets.length === 0) {
    return base;
  }
  return [...base, ...pluginSets];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value === 'string') {
    return value;
  }
  return typeof record.id === 'string' ? record.id : '';
}

/**
 * Applies a declarative configuration to Kong in dependency order.
 * Accepts an optional `setFieldsMap` (defaulting to generated `SET_FIELDS`)
 * so callers and tests can supply set-field metadata explicitly.
 */
export async function runApply<const P extends readonly string[] = string[]>(
  resources: KongResources,
  config: ApplyConfig<P>,
  options: ApplyOptions = {},
  setFieldsMap: Readonly<Record<string, readonly string[]>> = SET_FIELDS,
): Promise<ApplyResult> {
  const dryRun = options.dryRun ?? false;
  const prune = options.prune ?? false;
  const managedTag = options.tag ?? DEFAULT_MANAGED_TAG;

  const changes: ApplyChange[] = [];

  const knownIds: Record<RefResource, Map<string, string>> = {
    services: new Map(),
    routes: new Map(),
    consumers: new Map(),
  };
  const lookupMisses: Record<RefResource, Set<string>> = {
    services: new Set(),
    routes: new Set(),
    consumers: new Set(),
  };
  const pendingCreates: Record<RefResource | 'upstreams', Set<string>> = {
    services: new Set(),
    routes: new Set(),
    consumers: new Set(),
    upstreams: new Set(),
  };

  async function resolveReference(kind: RefResource, refValue: unknown): Promise<ResolvedRefValue> {
    if (refValue === null) {
      return null;
    }
    if (!isPlainObject(refValue)) {
      return UNRESOLVED_REF;
    }
    if (typeof refValue.id === 'string') {
      return refValue.id;
    }
    const lookupKey =
      kind === 'consumers'
        ? typeof refValue.username === 'string'
          ? refValue.username
          : undefined
        : typeof refValue.name === 'string'
          ? refValue.name
          : undefined;
    if (!lookupKey) {
      return UNRESOLVED_REF;
    }
    const cached = knownIds[kind].get(lookupKey);
    if (cached !== undefined) {
      return cached;
    }
    if (pendingCreates[kind].has(lookupKey) || lookupMisses[kind].has(lookupKey)) {
      return UNRESOLVED_REF;
    }

    const found =
      kind === 'services'
        ? await resources.services.find(lookupKey)
        : kind === 'routes'
          ? await resources.routes.find(lookupKey)
          : await resources.consumers.find(lookupKey);
    if (found) {
      knownIds[kind].set(lookupKey, found.id);
      return found.id;
    }
    lookupMisses[kind].add(lookupKey);
    return UNRESOLVED_REF;
  }

  async function runStep<T>(
    type: keyof ApplyConfig,
    key: string,
    action: ApplyChange['action'],
    fn: () => Promise<T>,
  ): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw new KongApplyError({ type, key, action }, buildResult(changes, dryRun), error);
    }
  }

  async function resolveRefFields(
    refFields: readonly (readonly [string, RefResource])[],
    desired: Record<string, unknown>,
  ): Promise<Record<string, ResolvedRefValue>> {
    const refs: Record<string, ResolvedRefValue> = {};
    for (const [fieldName, kind] of refFields) {
      if (desired[fieldName] !== undefined) {
        refs[fieldName] = await resolveReference(kind, desired[fieldName]);
      }
    }
    return refs;
  }

  async function applyStandard(params: {
    type: StandardResourceType;
    collection: Collection<TaggedEntity, unknown>;
    items: readonly Record<string, unknown>[] | undefined;
    keyField: string;
    refKind?: RefResource;
    trackPending?: RefResource | 'upstreams';
    expandUrl?: boolean;
    refFields?: readonly (readonly [string, RefResource])[];
    isPlugin?: boolean;
  }): Promise<void> {
    if (!params.items) {
      return;
    }
    for (const item of params.items) {
      const key = stringField(item, params.keyField);
      const desired = params.expandUrl
        ? (expandServiceInput(item as unknown as ServiceInput) as Record<string, unknown>)
        : { ...item };

      let existing = await runStep(params.type, key, 'unchanged', () =>
        params.collection.find(key),
      );
      let adopted = false;
      let resolvedRefs: Record<string, ResolvedRefValue> | undefined;

      if (!existing && params.isPlugin && params.refFields) {
        const pluginRefFields = params.refFields;
        resolvedRefs = await runStep(params.type, key, 'unchanged', () =>
          resolveRefFields(pluginRefFields, desired),
        );
        const scopeService = resolvedRefs.service ?? null;
        const scopeRoute = resolvedRefs.route ?? null;
        const scopeConsumer = resolvedRefs.consumer ?? null;
        if (
          scopeService !== UNRESOLVED_REF &&
          scopeRoute !== UNRESOLVED_REF &&
          scopeConsumer !== UNRESOLVED_REF
        ) {
          const foundByScope = await runStep(params.type, key, 'unchanged', () =>
            findPluginOnScope(resources, stringField(item, 'name'), {
              service: scopeService,
              route: scopeRoute,
              consumer: scopeConsumer,
            }),
          );
          if (foundByScope) {
            existing = foundByScope as unknown as TaggedEntity;
            adopted = true;
          }
        }
      }

      if (!existing) {
        const createPayload = {
          ...desired,
          tags: buildCreateTags(desired.tags as readonly string[] | null | undefined, managedTag),
        };
        if (!dryRun) {
          const created = await runStep(params.type, key, 'create', () =>
            params.collection.upsert(key, createPayload),
          );
          if (params.refKind) {
            knownIds[params.refKind].set(key, created.id);
          }
        } else if (params.trackPending) {
          pendingCreates[params.trackPending].add(key);
        }
        changes.push({ type: params.type, key, action: 'create' });
        continue;
      }

      if (params.refKind) {
        knownIds[params.refKind].set(key, existing.id);
      }

      if (params.refFields && resolvedRefs === undefined) {
        const entityRefFields = params.refFields;
        resolvedRefs = await runStep(params.type, key, 'update', () =>
          resolveRefFields(entityRefFields, desired),
        );
      }

      const pluginName = params.isPlugin ? stringField(item, 'name') : undefined;
      const setFields = getSetFieldsForEntity(setFieldsMap, params.type, pluginName);
      const diff = diffEntity(desired, existing as unknown as Record<string, unknown>, {
        setFields,
        managedTag,
        resolvedRefs,
      });

      if (diff.fields.length === 0) {
        changes.push({ type: params.type, key, action: 'unchanged' });
        continue;
      }

      if (!dryRun) {
        const updateKey = adopted ? existing.id : key;
        await runStep(params.type, key, 'update', () =>
          params.collection.update(updateKey, diff.patch),
        );
      }
      changes.push({ type: params.type, key, action: 'update', fields: diff.fields });
    }
  }

  const standardSpecs: Array<{
    type: StandardResourceType;
    collection: Collection<TaggedEntity, unknown>;
    items: readonly Record<string, unknown>[] | undefined;
    keyField: string;
    refKind?: RefResource;
    trackPending?: RefResource | 'upstreams';
    expandUrl?: boolean;
    refFields?: readonly (readonly [string, RefResource])[];
    isPlugin?: boolean;
  }> = [
    {
      type: 'certificates',
      collection: resources.certificates as unknown as Collection<TaggedEntity, unknown>,
      items: config.certificates as Array<Record<string, unknown>> | undefined,
      keyField: 'id',
    },
    {
      type: 'ca_certificates',
      collection: resources.caCertificates as unknown as Collection<TaggedEntity, unknown>,
      items: config.ca_certificates as Array<Record<string, unknown>> | undefined,
      keyField: 'id',
    },
    {
      type: 'snis',
      collection: resources.snis as unknown as Collection<TaggedEntity, unknown>,
      items: config.snis as Array<Record<string, unknown>> | undefined,
      keyField: 'name',
    },
    {
      type: 'vaults',
      collection: resources.vaults as unknown as Collection<TaggedEntity, unknown>,
      items: config.vaults as Array<Record<string, unknown>> | undefined,
      keyField: 'prefix',
    },
    {
      type: 'upstreams',
      collection: resources.upstreams as unknown as Collection<TaggedEntity, unknown>,
      items: config.upstreams as Array<Record<string, unknown>> | undefined,
      keyField: 'name',
      trackPending: 'upstreams',
    },
    {
      type: 'services',
      collection: resources.services as unknown as Collection<TaggedEntity, unknown>,
      items: config.services as Array<Record<string, unknown>> | undefined,
      keyField: 'name',
      refKind: 'services',
      trackPending: 'services',
      expandUrl: true,
    },
    {
      type: 'routes',
      collection: resources.routes as unknown as Collection<TaggedEntity, unknown>,
      items: config.routes as Array<Record<string, unknown>> | undefined,
      keyField: 'name',
      refKind: 'routes',
      trackPending: 'routes',
      refFields: [['service', 'services']],
    },
    {
      type: 'consumers',
      collection: resources.consumers as unknown as Collection<TaggedEntity, unknown>,
      items: config.consumers as Array<Record<string, unknown>> | undefined,
      keyField: 'username',
      refKind: 'consumers',
      trackPending: 'consumers',
    },
    {
      type: 'plugins',
      collection: resources.plugins as unknown as Collection<TaggedEntity, unknown>,
      items: config.plugins as Array<Record<string, unknown>> | undefined,
      keyField: 'instance_name',
      refFields: [
        ['service', 'services'],
        ['route', 'routes'],
        ['consumer', 'consumers'],
      ],
      isPlugin: true,
    },
  ];

  // Apply 1..5 (certificates through upstreams)
  for (const spec of standardSpecs.slice(0, 5)) {
    await applyStandard(spec);
  }

  // Apply 6: targets (created via POST below their upstream; matched by target address)
  if (config.targets && config.targets.length > 0) {
    const targetsByUpstream = new Map<string, Target[]>();

    for (const item of config.targets) {
      const { upstream, ...rest } = item;
      const changeKey = `${upstream}/${item.target}`;
      const desired = rest as Record<string, unknown>;

      let existingList = targetsByUpstream.get(upstream);
      if (existingList === undefined) {
        if (pendingCreates.upstreams.has(upstream)) {
          existingList = [];
        } else {
          existingList = await runStep('targets', changeKey, 'unchanged', async () => {
            try {
              return await resources.upstreams.targets(upstream).all();
            } catch (error) {
              if (dryRun && error instanceof KongHttpError && error.status === 404) {
                return [];
              }
              throw error;
            }
          });
        }
        targetsByUpstream.set(upstream, existingList);
      }

      const existing = existingList.find((t) => t.target === item.target);
      if (!existing) {
        const createPayload = {
          ...desired,
          tags: buildCreateTags(desired.tags as readonly string[] | null | undefined, managedTag),
        } as Omit<TargetInput, 'upstream'>;
        if (!dryRun) {
          const created = await runStep('targets', changeKey, 'create', () =>
            resources.upstreams.targets(upstream).create(createPayload),
          );
          existingList.push(created);
        }
        changes.push({ type: 'targets', key: changeKey, action: 'create' });
        continue;
      }

      const diff = diffEntity(desired, existing as unknown as Record<string, unknown>, {
        setFields: getSetFieldsForEntity(setFieldsMap, 'targets'),
        managedTag,
      });

      if (diff.fields.length === 0) {
        changes.push({ type: 'targets', key: changeKey, action: 'unchanged' });
        continue;
      }

      if (!dryRun) {
        const updated = await runStep('targets', changeKey, 'update', () =>
          resources.upstreams
            .targets(upstream)
            .update(existing.id, diff.patch as Partial<Omit<TargetInput, 'upstream'>>),
        );
        const idx = existingList.indexOf(existing);
        if (idx !== -1) {
          existingList[idx] = updated;
        }
      }
      changes.push({ type: 'targets', key: changeKey, action: 'update', fields: diff.fields });
    }
  }

  // Apply 7..10 (services through plugins)
  for (const spec of standardSpecs.slice(5)) {
    await applyStandard(spec);
  }

  // Prune in reverse dependency order
  if (prune) {
    async function pruneStandard(spec: (typeof standardSpecs)[number]): Promise<void> {
      const desiredKeys = new Set(
        (spec.items ?? []).map((item) => stringField(item, spec.keyField)),
      );
      const managed = await runStep(spec.type, '*', 'delete', () =>
        spec.collection.all({ tags: [managedTag] }),
      );
      for (const entity of managed) {
        if (!Array.isArray(entity.tags) || !entity.tags.includes(managedTag)) {
          continue;
        }
        const key = stringField(entity as unknown as Record<string, unknown>, spec.keyField);
        if (desiredKeys.has(key)) {
          continue;
        }
        if (!dryRun) {
          await runStep(spec.type, key, 'delete', () => spec.collection.delete(entity.id));
        }
        changes.push({ type: spec.type, key, action: 'delete' });
      }
    }

    // Reverse 10..7: plugins, consumers, routes, services
    for (const spec of [...standardSpecs.slice(5)].reverse()) {
      await pruneStandard(spec);
    }

    // Reverse 6: targets (pruned per upstream named in `upstreams` or `targets`)
    const namedUpstreams = new Set<string>([
      ...(config.upstreams ?? []).map((u) => u.name),
      ...(config.targets ?? []).map((t) => t.upstream),
    ]);
    const desiredTargetsByUpstream = new Map<string, Set<string>>();
    for (const t of config.targets ?? []) {
      let set = desiredTargetsByUpstream.get(t.upstream);
      if (!set) {
        set = new Set();
        desiredTargetsByUpstream.set(t.upstream, set);
      }
      set.add(t.target);
    }

    for (const upstreamName of namedUpstreams) {
      if (pendingCreates.upstreams.has(upstreamName)) {
        continue;
      }
      const managedTargets = await runStep('targets', `${upstreamName}/*`, 'delete', async () => {
        try {
          return await resources.upstreams.targets(upstreamName).all({ tags: [managedTag] });
        } catch (error) {
          if (dryRun && error instanceof KongHttpError && error.status === 404) {
            return [];
          }
          throw error;
        }
      });
      const desiredForUpstream = desiredTargetsByUpstream.get(upstreamName) ?? new Set<string>();
      for (const target of managedTargets) {
        if (!Array.isArray(target.tags) || !target.tags.includes(managedTag)) {
          continue;
        }
        if (desiredForUpstream.has(target.target)) {
          continue;
        }
        const changeKey = `${upstreamName}/${target.target}`;
        if (!dryRun) {
          await runStep('targets', changeKey, 'delete', () =>
            resources.upstreams.targets(upstreamName).delete(target.id),
          );
        }
        changes.push({ type: 'targets', key: changeKey, action: 'delete' });
      }
    }

    // Reverse 5..1: upstreams, vaults, snis, ca_certificates, certificates
    for (const spec of [...standardSpecs.slice(0, 5)].reverse()) {
      await pruneStandard(spec);
    }
  }

  return buildResult(changes, dryRun);
}
