import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AiApi,
  Kong,
  KongHttpError,
  type AiProxyConfig,
  type LlmRouteOptions,
  type Plugin,
  type Route,
  type Service,
} from '../../src/index.js';
import { captureHttpError } from '../support/errors.js';
import { createFakeFetch } from '../support/fake-fetch.js';
import { expectAbortedCall } from './abort-helper.js';

function makeKong() {
  const fake = createFakeFetch();
  const kong = new Kong({
    adminUrl: 'http://localhost:8001',
    fetch: fake.fetch,
  });
  return { fake, kong };
}

describe('AiApi', () => {
  it('is exposed as kong.ai', () => {
    const { kong } = makeKong();
    expect(kong.ai).toBeInstanceOf(AiApi);
  });

  it('llmRoute upserts service, route, and ai-proxy plugin in sequence with defaults', async () => {
    const { fake, kong } = makeKong();
    const svcId = '11111111-2222-4333-8444-555555555551';
    const rtId = '11111111-2222-4333-8444-555555555552';
    const plgId = '11111111-2222-4333-8444-555555555553';
    const service = { id: svcId, name: 'chat' };
    const route = { id: rtId, name: 'chat', service: { id: svcId }, paths: ['/chat'] };
    const plugin = {
      id: plgId,
      name: 'ai-proxy',
      instance_name: 'chat',
      route: { id: rtId },
      config: { route_type: 'llm/v1/chat', model: { provider: 'openai', name: 'gpt-4o' } },
    };
    fake.json(service).json(route).json(plugin);

    const result = await kong.ai.llmRoute({
      name: 'chat',
      paths: ['/chat'],
      provider: 'openai',
      model: 'gpt-4o',
    });

    expectTypeOf(result).toEqualTypeOf<{
      service: Service;
      route: Route;
      plugin: Plugin<'ai-proxy'>;
    }>();
    expect(result).toEqual({ service, route, plugin });

    expect(fake.requests).toHaveLength(3);
    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/services/chat',
    });
    expect(fake.requests[0]?.json).toEqual({
      name: 'chat',
      url: 'http://localhost:32000',
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/routes/chat',
    });
    expect(fake.requests[1]?.json).toEqual({
      name: 'chat',
      service: { id: svcId },
      paths: ['/chat'],
    });
    expect(fake.requests[2]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/chat',
    });
    expect(fake.requests[2]?.json).toEqual({
      name: 'ai-proxy',
      instance_name: 'chat',
      route: { id: rtId },
      config: {
        route_type: 'llm/v1/chat',
        model: {
          provider: 'openai',
          name: 'gpt-4o',
        },
      },
    });
  });

  it('llmRoute maps header auth, upstreamUrl, route options, tags, and merges config last', async () => {
    const { fake, kong } = makeKong();
    const svcId = '22222222-2222-4333-8444-555555555551';
    const rtId = '22222222-2222-4333-8444-555555555552';
    fake
      .json({ id: svcId, name: 'assistant' })
      .json({ id: rtId, name: 'assistant' })
      .json({ id: '22222222-2222-4333-8444-555555555553', name: 'ai-proxy', config: {} });

    await kong.ai.llmRoute({
      name: 'assistant',
      paths: ['/v1/chat'],
      hosts: ['ai.example.com'],
      methods: ['POST'],
      protocols: ['http', 'https'],
      provider: 'openai',
      model: 'gpt-4o',
      routeType: 'llm/v1/completions',
      auth: { headerName: 'Authorization', headerValue: 'Bearer sk-test' },
      upstreamUrl: 'http://upstream:8080/v1/completions',
      serviceUrl: 'http://upstream:8080',
      tags: ['ai', 'env:test'],
      config: {
        logging: { log_payloads: true },
        auth: { allow_override: true },
        model: {
          provider: 'openai',
          options: { temperature: 0.2 },
        },
      },
    });

    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/services/assistant',
    });
    expect(fake.requests[0]?.json).toEqual({
      name: 'assistant',
      url: 'http://upstream:8080',
      tags: ['ai', 'env:test'],
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/routes/assistant',
    });
    expect(fake.requests[1]?.json).toEqual({
      name: 'assistant',
      service: { id: svcId },
      paths: ['/v1/chat'],
      hosts: ['ai.example.com'],
      methods: ['POST'],
      protocols: ['http', 'https'],
      tags: ['ai', 'env:test'],
    });
    expect(fake.requests[2]).toMatchObject({
      method: 'PUT',
      url: 'http://localhost:8001/plugins/assistant',
    });
    expect(fake.requests[2]?.json).toEqual({
      name: 'ai-proxy',
      instance_name: 'assistant',
      route: { id: rtId },
      tags: ['ai', 'env:test'],
      config: {
        route_type: 'llm/v1/completions',
        logging: { log_payloads: true },
        auth: {
          header_name: 'Authorization',
          header_value: 'Bearer sk-test',
          allow_override: true,
        },
        model: {
          provider: 'openai',
          name: 'gpt-4o',
          options: {
            upstream_url: 'http://upstream:8080/v1/completions',
            temperature: 0.2,
          },
        },
      },
    });
  });

  it('llmRoute maps parameter auth and lets config override route_type and model.name', async () => {
    const { fake, kong } = makeKong();
    const rtId = '33333333-3333-4333-8333-333333333333';
    fake.json({ id: 'svc-3' }).json({ id: rtId }).json({ id: 'plg-3' });

    await kong.ai.llmRoute({
      name: 'param-auth',
      paths: ['/p'],
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      auth: { paramName: 'key', paramValue: 'api-key-1', paramLocation: 'query' },
      config: {
        route_type: 'preserve',
        model: { provider: 'gemini', name: 'gemini-override' },
      },
    });

    expect(fake.requests[2]?.json).toEqual({
      name: 'ai-proxy',
      instance_name: 'param-auth',
      route: { id: rtId },
      config: {
        route_type: 'preserve',
        auth: {
          param_name: 'key',
          param_value: 'api-key-1',
          param_location: 'query',
        },
        model: {
          provider: 'gemini',
          name: 'gemini-override',
        },
      },
    });
  });

  it('llmRoute lets explicit null overrides in config clear derived auth and model.options', async () => {
    const { fake, kong } = makeKong();
    const rtId = '44444444-4444-4444-8444-444444444444';
    fake.json({ id: 'svc-4' }).json({ id: rtId }).json({ id: 'plg-4' });

    await kong.ai.llmRoute({
      name: 'null-override',
      paths: ['/n'],
      provider: 'openai',
      model: 'gpt-4o',
      auth: { headerName: 'Authorization', headerValue: 'Bearer x' },
      upstreamUrl: 'http://upstream:8080/v1/chat/completions',
      config: {
        auth: null,
        model: { provider: 'openai', options: null },
      },
    });

    expect(fake.requests[2]?.json).toEqual({
      name: 'ai-proxy',
      instance_name: 'null-override',
      route: { id: rtId },
      config: {
        route_type: 'llm/v1/chat',
        auth: null,
        model: {
          provider: 'openai',
          name: 'gpt-4o',
          options: null,
        },
      },
    });
  });

  it('llmRoute rejects without rolling back or sending later requests when route upsert fails', async () => {
    const { fake, kong } = makeKong();
    fake.json({ id: 'svc-1', name: 'broken' }).json(
      {
        name: 'schema violation',
        code: 2,
        message: 'schema violation (paths: required field missing)',
      },
      400,
      { statusText: 'Bad Request' },
    );

    const err = await captureHttpError(
      kong.ai.llmRoute({
        name: 'broken',
        paths: ['/bad'],
        provider: 'openai',
        model: 'gpt-4o',
      }),
    );

    expect(err).toBeInstanceOf(KongHttpError);
    expect(err.status).toBe(400);
    expect(err.path).toBe('/routes/broken');
    expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'PUT http://localhost:8001/services/broken',
      'PUT http://localhost:8001/routes/broken',
    ]);
  });

  it('llmRoute rejects without rolling back when plugin enable fails after service and route upserts', async () => {
    const { fake, kong } = makeKong();
    fake
      .json({ id: 'svc-2', name: 'broken-plugin' })
      .json({ id: 'rt-2', name: 'broken-plugin' })
      .json({ name: 'schema violation', message: 'invalid model' }, 400);

    const err = await captureHttpError(
      kong.ai.llmRoute({
        name: 'broken-plugin',
        paths: ['/bad-plugin'],
        provider: 'openai',
        model: 'gpt-4o',
      }),
    );

    expect(err.status).toBe(400);
    expect(err.path).toBe('/plugins/broken-plugin');
    expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'PUT http://localhost:8001/services/broken-plugin',
      'PUT http://localhost:8001/routes/broken-plugin',
      'PUT http://localhost:8001/plugins/broken-plugin',
    ]);
  });

  it('forwards all six single-plugin AI helpers with full config bodies and scope to plugins.enable', async () => {
    const { fake, kong } = makeKong();
    for (let i = 0; i < 7; i += 1) {
      fake.json({ id: `p-${i}`, config: {} });
    }

    const proxyCfg: AiProxyConfig = {
      route_type: 'llm/v1/chat',
      model: { provider: 'openai', name: 'gpt-4o' },
    };
    const guardCfg = { deny_patterns: ['secret'] };
    const decoratorCfg = {
      prompts: { prepend: [{ role: 'system' as const, content: 'Be brief.' }] },
    };
    const templateCfg = { templates: [{ name: 't1', template: '{"messages":[]}' }] };
    const reqTransCfg = {
      prompt: 'Rewrite',
      llm: {
        route_type: 'llm/v1/chat' as const,
        model: { provider: 'openai' as const, name: 'gpt-4o' },
      },
    };
    const resTransCfg = {
      prompt: 'Summarize',
      llm: {
        route_type: 'llm/v1/chat' as const,
        model: { provider: 'openai' as const, name: 'gpt-4o' },
      },
    };
    const globalDecoratorCfg = {
      prompts: { prepend: [{ role: 'system' as const, content: 'Global rule.' }] },
    };

    const p1 = await kong.ai.proxy({ route: 'chat' }, proxyCfg);
    const p2 = await kong.ai.promptGuard({ route: 'chat' }, guardCfg);
    const p3 = await kong.ai.promptDecorator({ route: 'chat' }, decoratorCfg);
    const p4 = await kong.ai.promptTemplate({ service: 'llm' }, templateCfg);
    const p5 = await kong.ai.requestTransformer({ route: 'api' }, reqTransCfg);
    const p6 = await kong.ai.responseTransformer({ route: 'api' }, resTransCfg);
    const p7 = await kong.ai.promptDecorator(undefined, globalDecoratorCfg);

    expectTypeOf(p1).toEqualTypeOf<Plugin<'ai-proxy'>>();
    expectTypeOf(p2).toEqualTypeOf<Plugin<'ai-prompt-guard'>>();
    expectTypeOf(p3).toEqualTypeOf<Plugin<'ai-prompt-decorator'>>();
    expectTypeOf(p4).toEqualTypeOf<Plugin<'ai-prompt-template'>>();
    expectTypeOf(p5).toEqualTypeOf<Plugin<'ai-request-transformer'>>();
    expectTypeOf(p6).toEqualTypeOf<Plugin<'ai-response-transformer'>>();
    expectTypeOf(p7).toEqualTypeOf<Plugin<'ai-prompt-decorator'>>();

    expect(fake.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'PUT http://localhost:8001/plugins/ai-proxy.route.chat',
      'PUT http://localhost:8001/plugins/ai-prompt-guard.route.chat',
      'PUT http://localhost:8001/plugins/ai-prompt-decorator.route.chat',
      'PUT http://localhost:8001/plugins/ai-prompt-template.service.llm',
      'PUT http://localhost:8001/plugins/ai-request-transformer.route.api',
      'PUT http://localhost:8001/plugins/ai-response-transformer.route.api',
      'PUT http://localhost:8001/plugins/ai-prompt-decorator',
    ]);
    expect(fake.requests[0]?.json).toEqual({
      name: 'ai-proxy',
      instance_name: 'ai-proxy.route.chat',
      route: { name: 'chat' },
      config: proxyCfg,
    });
    expect(fake.requests[1]?.json).toEqual({
      name: 'ai-prompt-guard',
      instance_name: 'ai-prompt-guard.route.chat',
      route: { name: 'chat' },
      config: guardCfg,
    });
    expect(fake.requests[2]?.json).toEqual({
      name: 'ai-prompt-decorator',
      instance_name: 'ai-prompt-decorator.route.chat',
      route: { name: 'chat' },
      config: decoratorCfg,
    });
    expect(fake.requests[3]?.json).toEqual({
      name: 'ai-prompt-template',
      instance_name: 'ai-prompt-template.service.llm',
      service: { name: 'llm' },
      config: templateCfg,
    });
    expect(fake.requests[4]?.json).toEqual({
      name: 'ai-request-transformer',
      instance_name: 'ai-request-transformer.route.api',
      route: { name: 'api' },
      config: reqTransCfg,
    });
    expect(fake.requests[5]?.json).toEqual({
      name: 'ai-response-transformer',
      instance_name: 'ai-response-transformer.route.api',
      route: { name: 'api' },
      config: resTransCfg,
    });
    expect(fake.requests[6]?.json).toEqual({
      name: 'ai-prompt-decorator',
      instance_name: 'ai-prompt-decorator',
      config: globalDecoratorCfg,
    });
  });

  it('forwards AbortSignal on all AiApi methods and rejects when pre-aborted', async () => {
    const { fake, kong } = makeKong();

    await expectAbortedCall(fake, (signal) =>
      kong.ai.llmRoute({
        name: 'chat',
        paths: ['/chat'],
        provider: 'openai',
        model: 'gpt-4o',
        signal,
      }),
    );
    await expectAbortedCall(fake, (signal) =>
      kong.ai.proxy(
        { route: 'chat' },
        { route_type: 'llm/v1/chat', model: { provider: 'openai', name: 'gpt-4o' } },
        { signal },
      ),
    );
    await expectAbortedCall(fake, (signal) =>
      kong.ai.promptGuard({ route: 'chat' }, { deny_patterns: ['secret'] }, { signal }),
    );
    await expectAbortedCall(fake, (signal) =>
      kong.ai.promptDecorator(
        { route: 'chat' },
        { prompts: { prepend: [{ role: 'system', content: 'Be brief.' }] } },
        { signal },
      ),
    );
    await expectAbortedCall(fake, (signal) =>
      kong.ai.promptTemplate(
        { service: 'llm' },
        { templates: [{ name: 't1', template: '{}' }] },
        { signal },
      ),
    );
    await expectAbortedCall(fake, (signal) =>
      kong.ai.requestTransformer(
        { route: 'api' },
        {
          prompt: 'Rewrite',
          llm: { route_type: 'llm/v1/chat', model: { provider: 'openai', name: 'gpt-4o' } },
        },
        { signal },
      ),
    );
    await expectAbortedCall(fake, (signal) =>
      kong.ai.responseTransformer(
        { route: 'api' },
        {
          prompt: 'Summarize',
          llm: { route_type: 'llm/v1/chat', model: { provider: 'openai', name: 'gpt-4o' } },
        },
        { signal },
      ),
    );
  });

  it('forwards AbortSignal across intermediate steps of llmRoute', async () => {
    // 1. Abort after service upsert stops before route upsert
    {
      const controller = new AbortController();
      const reason = new Error('aborted after service');
      const { fake, kong } = makeKong();
      fake.handler(() => {
        controller.abort(reason);
        return new Response(JSON.stringify({ id: 'svc-1', name: 'chat' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      await expect(
        kong.ai.llmRoute({
          name: 'chat',
          paths: ['/chat'],
          provider: 'openai',
          model: 'gpt-4o',
          signal: controller.signal,
        }),
      ).rejects.toBe(reason);
      expect(fake.requests).toHaveLength(1);
    }

    // 2. Abort after route upsert stops before plugin enable
    {
      const controller = new AbortController();
      const reason = new Error('aborted after route');
      const { fake, kong } = makeKong();
      fake.json({ id: 'svc-1', name: 'chat' }).handler(() => {
        controller.abort(reason);
        return new Response(JSON.stringify({ id: 'rt-1', name: 'chat' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

      await expect(
        kong.ai.llmRoute({
          name: 'chat',
          paths: ['/chat'],
          provider: 'openai',
          model: 'gpt-4o',
          signal: controller.signal,
        }),
      ).rejects.toBe(reason);
      expect(fake.requests).toHaveLength(2);
    }
  });

  describe('type constraints (enforced by tsc)', () => {
    it('derives provider and routeType types directly from generated AiProxyConfig', () => {
      expectTypeOf<LlmRouteOptions['provider']>().toEqualTypeOf<
        AiProxyConfig['model']['provider']
      >();
      expectTypeOf<LlmRouteOptions['routeType']>().toEqualTypeOf<
        AiProxyConfig['route_type'] | undefined
      >();

      const checkInvalid = (kong: Kong) => {
        void kong.ai.llmRoute({
          name: 'bad',
          paths: ['/bad'],
          // @ts-expect-error unknown provider must not compile
          provider: 'not-a-provider',
          model: 'x',
        });
        void kong.ai.llmRoute({
          name: 'bad2',
          paths: ['/bad2'],
          provider: 'openai',
          model: 'x',
          // @ts-expect-error unknown routeType must not compile
          routeType: 'llm/v99/invalid',
        });
      };
      expect(typeof checkInvalid).toBe('function');
    });
  });
});
