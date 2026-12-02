import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kong, type KongOptions } from '../../src/index.js';

export type LiveTarget = 'oss-3.9' | 'ee-3.14';

export interface LiveEnv {
  target: LiveTarget;
  adminUrl: string;
  dblessAdminUrl: string;
  proxyUrl: string;
  upstreamUrl: string;
  upstreamInternalUrl: string;
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  receivedAt: string;
}

export interface EventuallyOptions {
  timeoutMs?: number;
  intervalMs?: number;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name} for live tests`);
  }
  return value;
}

export function getLiveEnv(): LiveEnv {
  const rawTarget = requireEnv('KONG_TARGET');
  if (rawTarget !== 'oss-3.9' && rawTarget !== 'ee-3.14') {
    throw new Error(`Unsupported KONG_TARGET '${rawTarget}'; expected 'oss-3.9' or 'ee-3.14'`);
  }
  return {
    target: rawTarget,
    adminUrl: requireEnv('KONG_ADMIN_URL'),
    dblessAdminUrl: requireEnv('KONG_DBLESS_ADMIN_URL'),
    proxyUrl: requireEnv('KONG_PROXY_URL'),
    upstreamUrl: requireEnv('KONG_UPSTREAM_URL'),
    upstreamInternalUrl: requireEnv('KONG_UPSTREAM_INTERNAL_URL'),
  };
}

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === 'localhost.' || lower === '::1' || lower === '[::1]') {
    return true;
  }
  const ipv4Match = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    return ipv4Match.slice(1).every((octet) => Number(octet) <= 255);
  }
  // Node's WHATWG URL normalises IPv4-mapped IPv6 loopback addresses
  // (for example `[::ffff:127.0.0.1]`) to `[::ffff:7fXX:XXXX]`.
  if (/^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(lower)) {
    return true;
  }
  return false;
}

export function assertSafeLiveAdminUrl(adminUrl: string, envVarName = 'KONG_ADMIN_URL'): void {
  if (process.env.KONG_LIVE_ALLOW_REMOTE === '1') {
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(adminUrl);
  } catch {
    throw new Error(
      `Refusing to run live tests: ${envVarName} is not a valid URL. Live tests create, modify, and delete gateway entities and only target loopback hosts unless KONG_LIVE_ALLOW_REMOTE=1 is set.`,
    );
  }
  if (!isLoopbackHostname(parsed.hostname)) {
    throw new Error(
      `Refusing to run live tests against non-loopback ${envVarName} host "${parsed.hostname}". ` +
        `Live tests create, modify, and delete gateway entities (and the destructive suite wipes every entity on the gateway). ` +
        `Point ${envVarName} at a local throwaway test gateway (127.0.0.1, localhost, or [::1]), or set KONG_LIVE_ALLOW_REMOTE=1 to override.`,
    );
  }
}

export function getLivePortOffset(): number {
  const raw = process.env.KONG_TEST_PORT_OFFSET ?? '0';
  if (!/^\d+$/.test(raw)) {
    throw new Error(`KONG_TEST_PORT_OFFSET must be a non-negative multiple of 200 (got '${raw}')`);
  }
  const offset = Number.parseInt(raw, 10);
  if (offset % 200 !== 0) {
    throw new Error(`KONG_TEST_PORT_OFFSET must be a non-negative multiple of 200 (got '${raw}')`);
  }
  return offset;
}

export function liveRequestLogPath(
  target: LiveTarget = getLiveEnv().target,
  offset: number = getLivePortOffset(),
): string {
  return fileURLToPath(
    new URL(`../../coverage/live-requests-${target}-${offset}.jsonl`, import.meta.url),
  );
}

function createLoggingFetch(
  logPath: string,
  baseFetch: typeof globalThis.fetch = globalThis.fetch,
): typeof globalThis.fetch {
  mkdirSync(dirname(logPath), { recursive: true });
  return async (input, init) => {
    const response = await baseFetch(input, init);
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(rawUrl);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const record = JSON.stringify({
      method,
      path: parsed.pathname,
      status: response.status,
    });
    appendFileSync(logPath, `${record}\n`, 'utf8');
    return response;
  };
}

export function liveKong(options: Partial<Omit<KongOptions, 'adminUrl'>> = {}): Kong {
  const env = getLiveEnv();
  assertSafeLiveAdminUrl(env.adminUrl, 'KONG_ADMIN_URL');
  const logPath = liveRequestLogPath(env.target);
  return new Kong({
    ...options,
    adminUrl: env.adminUrl,
    fetch: createLoggingFetch(logPath, options.fetch),
  });
}

export function liveDblessKong(options: Partial<Omit<KongOptions, 'adminUrl'>> = {}): Kong {
  const env = getLiveEnv();
  assertSafeLiveAdminUrl(env.dblessAdminUrl, 'KONG_DBLESS_ADMIN_URL');
  const logPath = liveRequestLogPath(env.target);
  return new Kong({
    ...options,
    adminUrl: env.dblessAdminUrl,
    fetch: createLoggingFetch(logPath, options.fetch),
  });
}

export function getProxyUrl(): string {
  return getLiveEnv().proxyUrl;
}

export async function getUpstreamRequests(pathPrefix?: string): Promise<RecordedRequest[]> {
  const { upstreamUrl } = getLiveEnv();
  const url = new URL('/__requests', upstreamUrl);
  if (pathPrefix !== undefined) {
    url.searchParams.set('path', pathPrefix);
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch upstream requests: HTTP ${response.status}`);
  }
  return (await response.json()) as RecordedRequest[];
}

export async function clearUpstreamRequests(): Promise<void> {
  const { upstreamUrl } = getLiveEnv();
  const response = await fetch(new URL('/__requests', upstreamUrl), { method: 'DELETE' });
  if (!response.ok) {
    throw new Error(`Failed to clear upstream requests: HTTP ${response.status}`);
  }
}

export function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function eventually<T>(
  fn: () => Promise<T> | T,
  options: EventuallyOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const intervalMs = options.intervalMs ?? 200;
  const deadline = Date.now() + timeoutMs;

  let lastError: unknown;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (Date.now() >= deadline) {
        throw lastError;
      }
      await sleep(intervalMs);
    }
  }
}
