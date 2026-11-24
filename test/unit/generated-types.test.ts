import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  AclInput,
  Plugin,
  PluginInput,
  Service,
  ServiceInput,
  TargetInput,
} from '../../src/generated/entities.js';
import {
  PLUGINS,
  type AiProxyConfig,
  type ConfigOf,
  type HttpLogConfig,
  type PluginName,
  type ProxyCacheConfig,
} from '../../src/generated/plugins.js';

describe('generated entity and plugin types', () => {
  it('types ServiceInput to accept shorthand url or host and reject invalid fields', () => {
    const byUrl: ServiceInput = { name: 'billing', url: 'https://example.com:8443/v1' };
    const byHost: ServiceInput = { host: 'example.com' };

    expect(byUrl.url).toBe('https://example.com:8443/v1');
    expect(byHost.host).toBe('example.com');

    const badPort: ServiceInput = {
      host: 'example.com',
      // @ts-expect-error port must be a number, not a string
      port: '80',
    };
    const badTimestamp: ServiceInput = {
      host: 'example.com',
      // @ts-expect-error created_at is omitted from entity input types
      created_at: 1700000000,
    };
    expect([badPort, badTimestamp]).toHaveLength(2);
  });

  it('types returned Service with non-null host and id and nullable name', () => {
    expectTypeOf<Service['id']>().toEqualTypeOf<string>();
    expectTypeOf<Service['host']>().toEqualTypeOf<string>();
    expectTypeOf<Service['name']>().toEqualTypeOf<string | null>();
  });

  it('requires http_endpoint on HttpLogConfig and allows omitting defaulted queue', () => {
    const valid: HttpLogConfig = { http_endpoint: 'https://logs.example.com/ingest' };
    expect(valid.http_endpoint).toBe('https://logs.example.com/ingest');

    // @ts-expect-error http_endpoint is required on HttpLogConfig
    const missingEndpoint: HttpLogConfig = {};
    const unknownField: HttpLogConfig = {
      http_endpoint: 'https://logs.example.com/ingest',
      // @ts-expect-error unknown property on HttpLogConfig
      nope: true,
    };
    expect([missingEndpoint, unknownField]).toHaveLength(2);
  });

  it('maps ConfigOf<N> to the plugin config type or Record<string, unknown> for custom plugins', () => {
    expectTypeOf<ConfigOf<'http-log'>>().toEqualTypeOf<HttpLogConfig>();
    expectTypeOf<ConfigOf<'x-custom'>>().toEqualTypeOf<Record<string, unknown>>();
    expectTypeOf<Plugin<'http-log'>['config']>().toEqualTypeOf<HttpLogConfig>();
    expectTypeOf<Plugin<'x-custom'>['config']>().toEqualTypeOf<Record<string, unknown>>();

    const pluginInput: PluginInput<'http-log'> = {
      name: 'http-log',
      config: { http_endpoint: 'https://logs.example.com' },
    };
    const customInput: PluginInput<'x-custom'> = {
      name: 'x-custom',
      config: { anything: 1 },
    };
    expect([pluginInput.name, customInput.name]).toEqual(['http-log', 'x-custom']);
  });

  it('quotes non-identifier members such as X-Cache-Status on ProxyCacheConfig', () => {
    type ResponseHeaders = NonNullable<ProxyCacheConfig['response_headers']>;
    expectTypeOf<ResponseHeaders['X-Cache-Status']>().toEqualTypeOf<boolean | null | undefined>();

    const cfg: ProxyCacheConfig = {
      strategy: 'memory',
      response_headers: {
        'X-Cache-Status': true,
        'X-Cache-Key': false,
      },
    };
    expect(cfg.response_headers?.['X-Cache-Status']).toBe(true);
  });

  it('merges 3.9 and 3.14 unions such as ai-proxy model.provider', () => {
    type Provider = AiProxyConfig['model']['provider'];

    // Present on both 3.9 and 3.14.
    expectTypeOf<'openai'>().toExtend<Provider>();
    // Accepted only on Kong Gateway 3.14.
    expectTypeOf<'ollama'>().toExtend<Provider>();
    expectTypeOf<'deepseek'>().toExtend<Provider>();

    const config: AiProxyConfig = {
      route_type: 'llm/v1/chat',
      model: { provider: 'ollama', name: 'llama3' },
    };
    expect(config.model.provider).toBe('ollama');

    const invalid: AiProxyConfig = {
      route_type: 'llm/v1/chat',
      // @ts-expect-error unsupported provider literal
      model: { provider: 'not-a-real-provider' },
    };
    expect(invalid.route_type).toBe('llm/v1/chat');
  });

  it('maps foreign references by id or name, or username for consumers', () => {
    const target: TargetInput = {
      upstream: { name: 'backend' },
      target: '127.0.0.1:8080',
    };
    const acl: AclInput = {
      consumer: { username: 'alice' },
      group: 'admins',
    };
    expect([target.target, acl.group]).toEqual(['127.0.0.1:8080', 'admins']);
  });

  it('exposes accurate PLUGINS scope and target metadata', () => {
    expect(PLUGINS['key-auth'].scopes).not.toContain('consumer');
    expect(PLUGINS.acme.scopes).toEqual(['global']);
    expect(PLUGINS['http-log'].targets).toEqual(['kong-3.9', 'kong-gateway-3.14']);
    expectTypeOf<keyof typeof PLUGINS>().toEqualTypeOf<PluginName>();
  });
});
