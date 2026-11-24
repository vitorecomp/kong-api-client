import type { Plugin, PluginInput } from './generated/entities.js';
import type { ConfigOf } from './generated/plugins.js';
import { PluginsResource } from './generated/resources.js';
import { segment, type CallOptions } from './transport.js';

interface EnabledPluginsResponse {
  enabled_plugins: string[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ASCII_INSTANCE_CHAR_RE = /^[A-Za-z0-9._~-]$/;

/** Scope attaching a plugin to a specific service, route, and/or consumer. */
export interface PluginScope {
  /** Service ID (UUID) or name. */
  service?: string;
  /** Route ID (UUID) or name. */
  route?: string;
  /** Consumer ID (UUID) or username. */
  consumer?: string;
}

/** Options accepted by {@link PluginsApi.enable}. */
export interface EnableOptions<N extends string> extends CallOptions {
  /** Scope to attach the plugin to. Omit for a global plugin. */
  on?: PluginScope;
  /** Plugin configuration, typed from the plugin name when known. */
  config?: ConfigOf<N>;
  /** Explicit Kong `instance_name`. Defaults to a name derived from the plugin name and scope. */
  instanceName?: string;
  /** Whether the plugin is enabled. */
  enabled?: boolean;
  /** Protocols on which the plugin runs. */
  protocols?: NonNullable<PluginInput['protocols']>;
  /** Tags attached to the plugin entity. */
  tags?: string[];
}

function sanitizeInstanceName(raw: string): string {
  // Kong's utf8_name validator accepts ASCII [A-Za-z0-9._~-] and non-ASCII UTF-8 bytes.
  // Replace only disallowed ASCII characters with '-'.
  let result = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code <= 0x7f && !ALLOWED_ASCII_INSTANCE_CHAR_RE.test(ch)) {
      result += '-';
    } else {
      result += ch;
    }
  }
  return result;
}

function deriveInstanceName(name: string, scope?: PluginScope): string {
  const parts = [name];
  if (scope?.service !== undefined) {
    parts.push('service', scope.service);
  }
  if (scope?.route !== undefined) {
    parts.push('route', scope.route);
  }
  if (scope?.consumer !== undefined) {
    parts.push('consumer', scope.consumer);
  }
  return sanitizeInstanceName(parts.join('.'));
}

function namedRef(value: string): { id: string } | { name: string } {
  return UUID_RE.test(value) ? { id: value } : { name: value };
}

function consumerRef(value: string): { id: string } | { username: string } {
  return UUID_RE.test(value) ? { id: value } : { username: value };
}

/** Extended `/plugins` resource adding idempotent `enable()`, enabled plugin listing, and legacy schema lookup. */
export class PluginsApi extends PluginsResource {
  /** Creates the plugin, or updates it when it already exists (`PUT /plugins/{instanceName}`). Safe to call repeatedly. */
  enable<const N extends string>(name: N, options?: EnableOptions<N>): Promise<Plugin<N>> {
    const instanceName = options?.instanceName ?? deriveInstanceName(name, options?.on);
    const input: PluginInput<N> = {
      name,
      instance_name: instanceName,
    };

    if (options?.on?.service !== undefined) {
      input.service = namedRef(options.on.service);
    }
    if (options?.on?.route !== undefined) {
      input.route = namedRef(options.on.route);
    }
    if (options?.on?.consumer !== undefined) {
      input.consumer = consumerRef(options.on.consumer);
    }
    if (options?.config !== undefined) {
      input.config = options.config;
    }
    if (options?.enabled !== undefined) {
      input.enabled = options.enabled;
    }
    if (options?.protocols !== undefined) {
      input.protocols = options.protocols;
    }
    if (options?.tags !== undefined) {
      input.tags = options.tags;
    }

    return this.upsert(
      instanceName,
      input,
      options?.signal ? { signal: options.signal } : undefined,
    );
  }

  /** Lists the names of all plugins enabled on the Kong node (`GET /plugins/enabled`). */
  async enabledNames(options?: CallOptions): Promise<string[]> {
    const response = await this.transport.request<EnabledPluginsResponse>({
      method: 'GET',
      path: '/plugins/enabled',
      signal: options?.signal,
    });
    return response.enabled_plugins;
  }

  /** Retrieves a plugin's config schema via the legacy endpoint (`GET /plugins/schema/{name}`). */
  async schema(name: string, options?: CallOptions): Promise<unknown> {
    const encoded = segment(name);
    return this.transport.request<unknown>({
      method: 'GET',
      path: `/plugins/schema/${encoded}`,
      signal: options?.signal,
    });
  }
}
