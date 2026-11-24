import { KongError } from '../errors.js';
import type { ServiceInput } from '../generated/entities.js';

type ServiceProtocol = NonNullable<ServiceInput['protocol']>;

const DEFAULT_PORTS: Readonly<Partial<Record<ServiceProtocol, number>>> = {
  http: 80,
  https: 443,
  grpc: 80,
  grpcs: 443,
  ws: 80,
  wss: 443,
};

const VALID_PROTOCOLS = new Set<string>([
  'grpc',
  'grpcs',
  'http',
  'https',
  'tcp',
  'tls',
  'tls_passthrough',
  'udp',
  'ws',
  'wss',
]);

/** Expanded Kong service fields derived from a shorthand `url`. */
export interface ExpandedServiceUrl {
  /** Service protocol (for example `'http'` or `'https'`). */
  protocol: ServiceProtocol;
  /** Upstream hostname or IP literal, preserving case as Kong stores it. */
  host: string;
  /** Upstream TCP/UDP port number. */
  port: number;
  /** Path prefix, or `null` when the URL had no path component. */
  path: string | null;
}

function extractRawHost(rawAuthority: string): string {
  // Drop optional userinfo (`user:pass@`)
  const atIndex = rawAuthority.lastIndexOf('@');
  const hostPort = atIndex === -1 ? rawAuthority : rawAuthority.slice(atIndex + 1);
  if (hostPort.startsWith('[')) {
    const closeBracket = hostPort.indexOf(']');
    if (closeBracket !== -1) {
      return hostPort.slice(0, closeBracket + 1);
    }
  }
  const colonIndex = hostPort.indexOf(':');
  return colonIndex === -1 ? hostPort : hostPort.slice(0, colonIndex);
}

/**
 * Expands a Kong service shorthand `url` into the `protocol`, `host`, `port`,
 * and `path` fields that Kong itself stores.
 */
export function expandServiceUrl(url: string): ExpandedServiceUrl {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (error) {
    throw new KongError(`Invalid service url "${url}"`, { cause: error });
  }

  const rawScheme = parsed.protocol.slice(0, -1).toLowerCase();
  if (!VALID_PROTOCOLS.has(rawScheme)) {
    throw new KongError(`Unsupported protocol "${rawScheme}" in service url "${url}"`);
  }
  const protocol = rawScheme as ServiceProtocol;

  const schemeSep = url.indexOf('://');
  if (schemeSep === -1) {
    throw new KongError(`Invalid service url "${url}"`);
  }
  const afterScheme = url.slice(schemeSep + 3);
  const pathStart = afterScheme.search(/[/?#]/);
  const rawAuthority = pathStart === -1 ? afterScheme : afterScheme.slice(0, pathStart);

  const host = extractRawHost(rawAuthority);
  if (host.length === 0) {
    throw new KongError(`Missing host in service url "${url}"`);
  }

  let port: number;
  if (parsed.port.length > 0) {
    port = Number(parsed.port);
  } else {
    const defaultPort = DEFAULT_PORTS[protocol];
    if (defaultPort === undefined) {
      throw new KongError(`Port is required for protocol "${protocol}" in service url "${url}"`);
    }
    port = defaultPort;
  }

  const path = pathStart === -1 || afterScheme[pathStart] !== '/' ? null : parsed.pathname;

  return { protocol, host, port, path };
}

/**
 * Returns a copy of a service input with `url` expanded into `protocol`,
 * `host`, `port`, and `path` (and the `url` key removed). Explicit fields on
 * `input` take precedence over values derived from `url`.
 */
export function expandServiceInput<T extends ServiceInput>(input: T): Omit<T, 'url'> {
  const { url, ...rest } = input;
  if (url === undefined) {
    return { ...rest };
  }
  const expanded = expandServiceUrl(url);
  const result: Record<string, unknown> = {
    protocol: expanded.protocol,
    host: expanded.host,
    port: expanded.port,
    path: expanded.path,
  };
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as Omit<T, 'url'>;
}
