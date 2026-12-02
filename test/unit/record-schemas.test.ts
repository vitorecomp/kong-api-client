import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  fetchJson,
  parseCliArgs,
  recordSchemas,
  validateGatewayTarget,
} from '../../scripts/record-schemas.mjs';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createTempRecorderRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'kac-rec-'));
  tempDirs.push(root);
  mkdirSync(join(root, 'schemas', 'kong-3.9', 'entities'), { recursive: true });
  mkdirSync(join(root, 'schemas', 'kong-3.9', 'plugins'), { recursive: true });

  writeFileSync(
    join(root, 'schemas', 'resources.json'),
    JSON.stringify({
      resources: {
        services: { path: 'services', entity: 'services', type: 'Service' },
        routes: { path: 'routes', entity: 'routes', type: 'Route' },
      },
    }),
    'utf8',
  );
  return root;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('schema recorder safety and normalization', () => {
  it('accepts only known target names in CLI parsing and target validation', () => {
    expect(() =>
      parseCliArgs(['--admin-url', 'http://127.0.0.1:8001', '--target', 'kong-3.8']),
    ).toThrow(/Unknown target "kong-3.8"/);

    expect(
      parseCliArgs(['--admin-url', 'http://127.0.0.1:8001/', '--target', 'kong-3.9']),
    ).toMatchObject({
      adminUrl: 'http://127.0.0.1:8001',
      target: 'kong-3.9',
      structureOnly: false,
    });

    expect(() => {
      validateGatewayTarget('unknown', 'community', '3.9.5', false);
    }).toThrow(/Unknown target/);
  });

  it('verifies gateway edition and version against the target and refuses enterprise without --structure-only', () => {
    expect(() => {
      validateGatewayTarget('kong-3.9', 'enterprise', '3.9.5', false);
    }).toThrow(/enterprise.*--structure-only/i);
    expect(() => {
      validateGatewayTarget('kong-3.9', 'enterprise', '3.9.5', true);
    }).toThrow(/Expected gateway edition "community".*got "enterprise"/);
    expect(() => {
      validateGatewayTarget('kong-3.9', 'community', '3.8.1', false);
    }).toThrow(/Expected gateway version matching 3\.9\.\*.*got "3\.8\.1"/);
    expect(() => {
      validateGatewayTarget('kong-gateway-3.14', 'enterprise', '3.14.0.18', false);
    }).toThrow(/without --structure-only/);
    expect(() => {
      validateGatewayTarget('kong-gateway-3.14', 'community', '3.14.0.18', true);
    }).toThrow(/Expected gateway edition "enterprise".*got "community"/);
    expect(() => {
      validateGatewayTarget('kong-gateway-3.14', 'enterprise', '3.13.0.0', true);
    }).toThrow(/Expected gateway version matching 3\.14\.\*.*got "3\.13\.0\.0"/);

    expect(() => {
      validateGatewayTarget('kong-3.9', 'community', '3.9.5', false);
    }).not.toThrow();
    expect(() => {
      validateGatewayTarget('kong-gateway-3.14', 'enterprise', '3.14.0.18', true);
    }).not.toThrow();
  });

  it('fetches everything into memory before replacing any existing committed files', async () => {
    const root = createTempRecorderRepo();
    const sentinelInfo = join(root, 'schemas', 'kong-3.9', 'info.json');
    const sentinelEntity = join(root, 'schemas', 'kong-3.9', 'entities', 'services.json');
    const sentinelPlugin = join(root, 'schemas', 'kong-3.9', 'plugins', 'old-plugin.json');
    writeFileSync(sentinelInfo, '{"sentinel":true}\n', 'utf8');
    writeFileSync(sentinelEntity, '{"sentinel":"services"}\n', 'utf8');
    writeFileSync(sentinelPlugin, '{"sentinel":"plugin"}\n', 'utf8');

    const failingFetch: typeof fetch = (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/')) {
        return Promise.resolve(
          jsonResponse({
            version: '3.9.5',
            edition: 'community',
            plugins: { available_on_server: ['acl'] },
          }),
        );
      }
      if (url.endsWith('/endpoints')) {
        return Promise.resolve(jsonResponse({ data: ['/services', '/routes'] }));
      }
      if (url.endsWith('/schemas/routes')) {
        return Promise.resolve(jsonResponse({ fields: [{ id: { type: 'string' } }] }));
      }
      if (url.endsWith('/schemas/services')) {
        return Promise.resolve(new Response('boom', { status: 500, statusText: 'Server Error' }));
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    };

    await expect(
      recordSchemas({
        adminUrl: 'http://127.0.0.1:8001',
        target: 'kong-3.9',
        repoRoot: root,
        fetchImpl: failingFetch,
      }),
    ).rejects.toThrow(/HTTP 500/);

    expect(readFileSync(sentinelInfo, 'utf8')).toBe('{"sentinel":true}\n');
    expect(readFileSync(sentinelEntity, 'utf8')).toBe('{"sentinel":"services"}\n');
    expect(readFileSync(sentinelPlugin, 'utf8')).toBe('{"sentinel":"plugin"}\n');
    expect(existsSync(join(root, 'schemas', 'kong-3.9', 'entities', 'routes.json'))).toBe(false);
  });

  it('aborts hung requests with a timeout error and leaves existing files untouched', async () => {
    const root = createTempRecorderRepo();
    const sentinelInfo = join(root, 'schemas', 'kong-3.9', 'info.json');
    writeFileSync(sentinelInfo, '{"sentinel":true}\n', 'utf8');

    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const onAbort = () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (init?.signal?.aborted) {
          onAbort();
          return;
        }
        init?.signal?.addEventListener('abort', onAbort, { once: true });
      });

    await expect(
      fetchJson('http://127.0.0.1:8001', '/', { timeoutMs: 20, fetchImpl: hangingFetch }),
    ).rejects.toThrow(/timed out after 20ms/);

    await expect(
      recordSchemas({
        adminUrl: 'http://127.0.0.1:8001',
        target: 'kong-3.9',
        repoRoot: root,
        timeoutMs: 20,
        fetchImpl: hangingFetch,
      }),
    ).rejects.toThrow(/timed out after 20ms/);

    expect(readFileSync(sentinelInfo, 'utf8')).toBe('{"sentinel":true}\n');
  });

  it('refuses enterprise target without --structure-only before sending any requests', async () => {
    const root = createTempRecorderRepo();
    let calls = 0;
    const countingFetch: typeof fetch = () => {
      calls += 1;
      return Promise.resolve(jsonResponse({}));
    };

    await expect(
      recordSchemas({
        adminUrl: 'http://127.0.0.1:8001',
        target: 'kong-gateway-3.14',
        structureOnly: false,
        repoRoot: root,
        fetchImpl: countingFetch,
      }),
    ).rejects.toThrow(/--structure-only/);

    expect(calls).toBe(0);
  });

  it('writes normalized recordings and strips session ephemeral defaults when all fetches succeed', async () => {
    const root = createTempRecorderRepo();
    const stalePlugin = join(root, 'schemas', 'kong-3.9', 'plugins', 'stale.json');
    writeFileSync(stalePlugin, '{}', 'utf8');

    const okFetch: typeof fetch = (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/')) {
        return Promise.resolve(
          jsonResponse({
            version: '3.9.5',
            edition: 'community',
            plugins: { available_on_server: { session: true } },
          }),
        );
      }
      if (url.endsWith('/endpoints')) {
        return Promise.resolve(jsonResponse({ data: ['/services', '/routes'] }));
      }
      if (url.endsWith('/schemas/routes')) {
        return Promise.resolve(
          jsonResponse({
            entity_checks: [{ at_least_one_of: ['hosts', 'paths'] }],
            fields: [{ id: { type: 'string' } }],
          }),
        );
      }
      if (url.endsWith('/schemas/services')) {
        return Promise.resolve(jsonResponse({ fields: [{ host: { type: 'string' } }] }));
      }
      if (url.endsWith('/schemas/plugins/session')) {
        return Promise.resolve(
          jsonResponse({
            fields: [
              {
                config: {
                  type: 'record',
                  fields: [{ secret: { type: 'string', default: 'random-boot-secret' } }],
                },
              },
            ],
          }),
        );
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    };

    const summary = await recordSchemas({
      adminUrl: 'http://127.0.0.1:8001',
      target: 'kong-3.9',
      repoRoot: root,
      fetchImpl: okFetch,
    });

    expect(summary).toEqual({
      target: 'kong-3.9',
      edition: 'community',
      version: '3.9.5',
      endpointsCount: 2,
      entitiesCount: 2,
      pluginsCount: 1,
    });
    expect(existsSync(stalePlugin)).toBe(false);

    const sessionJson = JSON.parse(
      readFileSync(join(root, 'schemas', 'kong-3.9', 'plugins', 'session.json'), 'utf8'),
    ) as { fields: Array<{ config: { fields: Array<{ secret: Record<string, unknown> }> } }> };
    expect(sessionJson.fields[0]?.config.fields[0]?.secret).not.toHaveProperty('default');

    const infoJson = JSON.parse(
      readFileSync(join(root, 'schemas', 'kong-3.9', 'info.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(infoJson).toEqual({
      edition: 'community',
      image: 'kong:3.9.5',
      target: 'kong-3.9',
      version: '3.9.5',
    });
  });
});
