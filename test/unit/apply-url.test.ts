import { describe, expect, it } from 'vitest';
import { expandServiceInput, expandServiceUrl } from '../../src/apply/url.js';
import { KongError } from '../../src/index.js';

describe('expandServiceUrl', () => {
  it.each([
    {
      url: 'http://example.com',
      expected: { protocol: 'http', host: 'example.com', port: 80, path: null },
    },
    {
      url: 'http://example.com/',
      expected: { protocol: 'http', host: 'example.com', port: 80, path: '/' },
    },
    {
      url: 'http://example.com/v1/api',
      expected: { protocol: 'http', host: 'example.com', port: 80, path: '/v1/api' },
    },
    {
      url: 'http://example.com:8080/api',
      expected: { protocol: 'http', host: 'example.com', port: 8080, path: '/api' },
    },
    {
      url: 'https://example.com',
      expected: { protocol: 'https', host: 'example.com', port: 443, path: null },
    },
    {
      url: 'https://example.com/',
      expected: { protocol: 'https', host: 'example.com', port: 443, path: '/' },
    },
    {
      url: 'https://example.com:8443/v2',
      expected: { protocol: 'https', host: 'example.com', port: 8443, path: '/v2' },
    },
    {
      url: 'grpc://grpc.example.com',
      expected: { protocol: 'grpc', host: 'grpc.example.com', port: 80, path: null },
    },
    {
      url: 'grpcs://grpc.example.com/svc',
      expected: { protocol: 'grpcs', host: 'grpc.example.com', port: 443, path: '/svc' },
    },
    {
      url: 'ws://ws.example.com',
      expected: { protocol: 'ws', host: 'ws.example.com', port: 80, path: null },
    },
    {
      url: 'wss://ws.example.com/chat',
      expected: { protocol: 'wss', host: 'ws.example.com', port: 443, path: '/chat' },
    },
    {
      url: 'tcp://db.example.com:5432',
      expected: { protocol: 'tcp', host: 'db.example.com', port: 5432, path: null },
    },
    {
      url: 'http://EXAMPLE.COM/v1',
      expected: { protocol: 'http', host: 'EXAMPLE.COM', port: 80, path: '/v1' },
    },
    {
      url: 'http://[::1]:8080/echo',
      expected: { protocol: 'http', host: '[::1]', port: 8080, path: '/echo' },
    },
    {
      url: 'http://user:pass@example.com:9000/v1',
      expected: { protocol: 'http', host: 'example.com', port: 9000, path: '/v1' },
    },
    {
      url: 'http://example.com?ignored=1',
      expected: { protocol: 'http', host: 'example.com', port: 80, path: null },
    },
  ])('expands $url accurately', ({ url, expected }) => {
    expect(expandServiceUrl(url)).toEqual(expected);
  });

  it('throws KongError on invalid, unsupported, or portless non-HTTP URLs', () => {
    expect(() => expandServiceUrl('not-a-url')).toThrow(KongError);
    expect(() => expandServiceUrl('ftp://example.com/file')).toThrow(KongError);
    expect(() => expandServiceUrl('tcp://example.com')).toThrow(KongError);
    expect(() => expandServiceUrl('http:example.com')).toThrow(KongError);
    expect(() => expandServiceUrl('http:///only-path')).toThrow(KongError);
  });
});

describe('expandServiceInput', () => {
  it('returns a copy unchanged when url is absent', () => {
    const input = { name: 'svc', host: 'example.com', port: 8080 };
    expect(expandServiceInput(input)).toEqual(input);
  });

  it('expands url, drops the url key, and lets explicit fields override', () => {
    expect(expandServiceInput({ name: 'svc', url: 'https://api.example.com/v1' })).toEqual({
      name: 'svc',
      protocol: 'https',
      host: 'api.example.com',
      port: 443,
      path: '/v1',
    });

    expect(
      expandServiceInput({
        name: 'svc',
        url: 'http://api.example.com:8080/v1',
        port: 9090,
        retries: 3,
      }),
    ).toEqual({
      name: 'svc',
      protocol: 'http',
      host: 'api.example.com',
      port: 9090,
      path: '/v1',
      retries: 3,
    });
  });
});
