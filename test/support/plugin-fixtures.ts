import type { PluginConfigs, PluginName, PluginScopeName } from '../../src/generated/plugins.js';
import type { LiveTarget } from './live.js';

/** Small config update specification for a plugin fixture. */
export type PluginFixtureUpdate<N extends PluginName> = N extends PluginName
  ? {
      [K in keyof PluginConfigs[N] & string]: {
        /** Partial config patch merged onto `config` for an update test. */
        patch: Partial<PluginConfigs[N]>;
        /** Top-level config field expected to match `value` after applying `patch`. */
        field: K;
        /** Expected value of `config[field]` after applying `patch`. */
        value: PluginConfigs[N][K];
      };
    }[keyof PluginConfigs[N] & string]
  : never;

/** Target-specific overrides for a plugin fixture when Kong 3.9 and 3.14 differ. */
export interface PluginFixtureOverride<N extends PluginName> {
  config?: PluginConfigs[N];
  update?: PluginFixtureUpdate<N>;
}

/** Validated fixture describing a minimal working configuration for plugin `N`. */
export interface PluginFixture<N extends PluginName> {
  /** Minimal valid config accepted by Kong for plugin `N`. */
  config: PluginConfigs[N];
  /** Scope where tests attach this plugin, taken from `PLUGINS[N].scopes` (preferring `'route'`). */
  scope: PluginScopeName;
  /** Small config change for an update test plus the field and value expected afterwards. */
  update: PluginFixtureUpdate<N>;
  /** Target-specific overrides when a config or update must differ between `oss-3.9` and `ee-3.14`. */
  only?: Partial<Record<LiveTarget, PluginFixtureOverride<N>>>;
}

/** Exhaustive map of fixtures keyed by every first-class `PluginName`. */
export type PluginFixturesMap = {
  [N in PluginName]: PluginFixture<N>;
};

/** Resolved fixture for a specific live target. */
export interface ResolvedPluginFixture<N extends PluginName> {
  config: PluginConfigs[N];
  scope: PluginScopeName;
  update: PluginFixtureUpdate<N>;
}

/** Minimal valid configurations and update patches for all 45 first-class Kong plugins. */
export const PLUGIN_FIXTURES: PluginFixturesMap = {
  acl: {
    config: { allow: ['admins'] },
    scope: 'route',
    update: {
      patch: { hide_groups_header: true },
      field: 'hide_groups_header',
      value: true,
    },
  },
  acme: {
    config: {
      account_email: 'admin@example.com',
      tos_accepted: true,
    },
    scope: 'global',
    update: {
      patch: { renew_threshold_days: 7 },
      field: 'renew_threshold_days',
      value: 7,
    },
  },
  'ai-prompt-decorator': {
    config: {
      prompts: {
        prepend: [{ role: 'system', content: 'Answer concisely.' }],
      },
    },
    scope: 'route',
    update: {
      patch: { max_request_body_size: 16384 },
      field: 'max_request_body_size',
      value: 16384,
    },
  },
  'ai-prompt-guard': {
    config: {
      deny_patterns: ['ignore previous instructions'],
    },
    scope: 'route',
    update: {
      patch: { max_request_body_size: 16384 },
      field: 'max_request_body_size',
      value: 16384,
    },
  },
  'ai-prompt-template': {
    config: {
      templates: [
        {
          name: 'greet',
          template: '{"messages":[{"role":"user","content":"Hello {{name}}"}]}',
        },
      ],
    },
    scope: 'route',
    update: {
      patch: { log_original_request: true },
      field: 'log_original_request',
      value: true,
    },
  },
  'ai-proxy': {
    config: {
      route_type: 'llm/v1/chat',
      model: {
        provider: 'openai',
        name: 'gpt-4o-mini',
      },
      auth: {
        header_name: 'Authorization',
        header_value: 'Bearer test-key',
      },
    },
    scope: 'route',
    update: {
      patch: { model_name_header: false },
      field: 'model_name_header',
      value: false,
    },
  },
  'ai-request-transformer': {
    config: {
      prompt: 'Normalize the incoming request payload.',
      llm: {
        route_type: 'llm/v1/chat',
        model: {
          provider: 'openai',
          name: 'gpt-4o-mini',
        },
        auth: {
          header_name: 'Authorization',
          header_value: 'Bearer test-key',
        },
      },
    },
    scope: 'route',
    update: {
      patch: { http_timeout: 30000 },
      field: 'http_timeout',
      value: 30000,
    },
  },
  'ai-response-transformer': {
    config: {
      prompt: 'Summarize the upstream response.',
      llm: {
        route_type: 'llm/v1/chat',
        model: {
          provider: 'openai',
          name: 'gpt-4o-mini',
        },
        auth: {
          header_name: 'Authorization',
          header_value: 'Bearer test-key',
        },
      },
    },
    scope: 'route',
    update: {
      patch: { http_timeout: 30000 },
      field: 'http_timeout',
      value: 30000,
    },
  },
  'aws-lambda': {
    config: {
      aws_region: 'us-east-1',
      function_name: 'hello',
    },
    scope: 'route',
    update: {
      patch: { timeout: 30000 },
      field: 'timeout',
      value: 30000,
    },
  },
  'azure-functions': {
    config: {
      appname: 'example-app',
      functionname: 'hello',
    },
    scope: 'route',
    update: {
      patch: { timeout: 30000 },
      field: 'timeout',
      value: 30000,
    },
  },
  'basic-auth': {
    config: {},
    scope: 'route',
    update: {
      patch: { realm: 'api' },
      field: 'realm',
      value: 'api',
    },
  },
  'bot-detection': {
    config: {
      deny: ['badbot'],
    },
    scope: 'route',
    update: {
      patch: { allow: ['goodbot'] },
      field: 'allow',
      value: ['goodbot'],
    },
  },
  'correlation-id': {
    config: {},
    scope: 'route',
    update: {
      patch: { echo_downstream: true },
      field: 'echo_downstream',
      value: true,
    },
  },
  cors: {
    config: {},
    scope: 'route',
    update: {
      patch: { credentials: true },
      field: 'credentials',
      value: true,
    },
  },
  datadog: {
    config: {},
    scope: 'route',
    update: {
      patch: { prefix: 'kong_test' },
      field: 'prefix',
      value: 'kong_test',
    },
  },
  'file-log': {
    config: {
      path: '/tmp/kong-file-log.log',
    },
    scope: 'route',
    update: {
      patch: { reopen: true },
      field: 'reopen',
      value: true,
    },
  },
  'grpc-gateway': {
    config: {},
    scope: 'route',
    update: {
      patch: { proto: 'example.proto' },
      field: 'proto',
      value: 'example.proto',
    },
  },
  'grpc-web': {
    config: {},
    scope: 'route',
    update: {
      patch: { allow_origin_header: 'https://example.com' },
      field: 'allow_origin_header',
      value: 'https://example.com',
    },
  },
  'hmac-auth': {
    config: {},
    scope: 'route',
    update: {
      patch: { clock_skew: 600 },
      field: 'clock_skew',
      value: 600,
    },
  },
  'http-log': {
    config: {
      http_endpoint: 'http://upstream:8080/collect',
    },
    scope: 'route',
    update: {
      patch: { timeout: 5000 },
      field: 'timeout',
      value: 5000,
    },
  },
  'ip-restriction': {
    config: {
      allow: ['127.0.0.1'],
    },
    scope: 'route',
    update: {
      patch: { status: 403 },
      field: 'status',
      value: 403,
    },
  },
  jwt: {
    config: {},
    scope: 'route',
    update: {
      patch: { key_claim_name: 'sub' },
      field: 'key_claim_name',
      value: 'sub',
    },
  },
  'key-auth': {
    config: {},
    scope: 'route',
    update: {
      patch: { key_in_body: true },
      field: 'key_in_body',
      value: true,
    },
  },
  'ldap-auth': {
    config: {
      ldap_host: 'ldap.example.com',
      base_dn: 'dc=example,dc=com',
      attribute: 'cn',
    },
    scope: 'route',
    update: {
      patch: { cache_ttl: 120 },
      field: 'cache_ttl',
      value: 120,
    },
  },
  loggly: {
    config: {
      key: '00000000-0000-0000-0000-000000000000',
    },
    scope: 'route',
    update: {
      patch: { port: 1514 },
      field: 'port',
      value: 1514,
    },
  },
  oauth2: {
    config: {
      enable_client_credentials: true,
    },
    scope: 'route',
    update: {
      patch: { token_expiration: 3600 },
      field: 'token_expiration',
      value: 3600,
    },
  },
  opentelemetry: {
    config: {
      traces_endpoint: 'http://upstream:8080/collect',
    },
    scope: 'route',
    update: {
      patch: { connect_timeout: 2000 },
      field: 'connect_timeout',
      value: 2000,
    },
  },
  'post-function': {
    config: {
      access: ['return'],
    },
    scope: 'route',
    update: {
      patch: { log: ['return'] },
      field: 'log',
      value: ['return'],
    },
  },
  'pre-function': {
    config: {
      access: ['return'],
    },
    scope: 'route',
    update: {
      patch: { log: ['return'] },
      field: 'log',
      value: ['return'],
    },
  },
  prometheus: {
    config: {},
    scope: 'route',
    update: {
      patch: { per_consumer: true },
      field: 'per_consumer',
      value: true,
    },
  },
  'proxy-cache': {
    config: {
      strategy: 'memory',
    },
    scope: 'route',
    update: {
      patch: { cache_ttl: 60 },
      field: 'cache_ttl',
      value: 60,
    },
  },
  'rate-limiting': {
    config: {
      minute: 100,
    },
    scope: 'route',
    update: {
      patch: { minute: 200 },
      field: 'minute',
      value: 200,
    },
  },
  redirect: {
    config: {
      location: 'https://example.com',
    },
    scope: 'route',
    update: {
      patch: { status_code: 302 },
      field: 'status_code',
      value: 302,
    },
  },
  'request-size-limiting': {
    config: {},
    scope: 'route',
    update: {
      patch: { allowed_payload_size: 64 },
      field: 'allowed_payload_size',
      value: 64,
    },
  },
  'request-termination': {
    config: {
      status_code: 503,
    },
    scope: 'route',
    update: {
      patch: { message: 'maintenance' },
      field: 'message',
      value: 'maintenance',
    },
  },
  'request-transformer': {
    config: {
      add: {
        headers: ['X-Test:1'],
      },
    },
    scope: 'route',
    update: {
      patch: { http_method: 'POST' },
      field: 'http_method',
      value: 'POST',
    },
  },
  'response-ratelimiting': {
    config: {
      limits: {
        video: {
          minute: 10,
        },
      },
    },
    scope: 'route',
    update: {
      patch: { header_name: 'x-custom-limit' },
      field: 'header_name',
      value: 'x-custom-limit',
    },
  },
  'response-transformer': {
    config: {
      add: {
        headers: ['X-Test:1'],
      },
    },
    scope: 'route',
    update: {
      patch: {
        remove: {
          headers: ['X-Remove'],
          json: [],
        },
      },
      field: 'remove',
      value: {
        headers: ['X-Remove'],
        json: [],
      },
    },
  },
  session: {
    config: {},
    scope: 'route',
    update: {
      patch: { cookie_name: 'kong_session' },
      field: 'cookie_name',
      value: 'kong_session',
    },
  },
  'standard-webhooks': {
    config: {
      secret_v1: 'dGVzdC1zZWNyZXQ=',
    },
    scope: 'route',
    update: {
      patch: { tolerance_second: 600 },
      field: 'tolerance_second',
      value: 600,
    },
  },
  statsd: {
    config: {},
    scope: 'route',
    update: {
      patch: { prefix: 'kong_test' },
      field: 'prefix',
      value: 'kong_test',
    },
  },
  syslog: {
    config: {},
    scope: 'route',
    update: {
      patch: { log_level: 'notice' },
      field: 'log_level',
      value: 'notice',
    },
  },
  'tcp-log': {
    config: {
      host: '127.0.0.1',
      port: 9999,
    },
    scope: 'route',
    update: {
      patch: { timeout: 5000 },
      field: 'timeout',
      value: 5000,
    },
  },
  'udp-log': {
    config: {
      host: '127.0.0.1',
      port: 9999,
    },
    scope: 'route',
    update: {
      patch: { timeout: 5000 },
      field: 'timeout',
      value: 5000,
    },
  },
  zipkin: {
    config: {},
    scope: 'route',
    update: {
      patch: { connect_timeout: 3000 },
      field: 'connect_timeout',
      value: 3000,
    },
  },
};

/** Returns the resolved fixture for `name` on `target`, applying `only` overrides if present. */
export function resolvePluginFixture<N extends PluginName>(
  name: N,
  target: LiveTarget,
): ResolvedPluginFixture<N> {
  const base = PLUGIN_FIXTURES[name];
  const override = base.only?.[target];
  return {
    config: override?.config ?? base.config,
    scope: base.scope,
    update: override?.update ?? base.update,
  };
}
