import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Kong, RESOURCE_TEMPLATES } from '../../src/index.js';
import { ENDPOINT_CALLS } from '../support/endpoint-calls.js';
import { createFakeFetch } from '../support/fake-fetch.js';

interface SpecialEndpointDecl {
  methods: string[];
  call: string;
}

interface EndpointsFile {
  special: Record<string, SpecialEndpointDecl>;
}

interface ResourceNestedDecl {
  path: string;
}

interface ResourceDecl {
  path: string;
  topLevel?: boolean;
  nested?: Record<string, ResourceNestedDecl>;
  single?: Record<string, ResourceNestedDecl>;
}

interface ResourcesFile {
  resources: Record<string, ResourceDecl>;
}

function readJson<T>(relativePath: string): T {
  const raw = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  return JSON.parse(raw) as T;
}

function templateToRegex(template: string): RegExp {
  const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\\\}/g, '[^/]+');
  return new RegExp(`^${escaped}$`);
}

function matchMostLiteralTemplate(pathname: string, templates: readonly string[]): string | null {
  const pathSegments = pathname === '/' ? [] : pathname.slice(1).split('/');
  let best: { template: string; literalCount: number } | null = null;

  for (const template of templates) {
    const tmplSegments = template === '/' ? [] : template.slice(1).split('/');
    if (tmplSegments.length !== pathSegments.length) {
      continue;
    }
    let literalCount = 0;
    let matches = true;
    for (let i = 0; i < tmplSegments.length; i += 1) {
      const expected = tmplSegments[i];
      const actual = pathSegments[i];
      if (expected === '{}') {
        if (!actual) {
          matches = false;
          break;
        }
      } else if (expected === actual) {
        literalCount += 1;
      } else {
        matches = false;
        break;
      }
    }
    if (matches && (!best || literalCount > best.literalCount)) {
      best = { template, literalCount };
    }
  }

  return best ? best.template : null;
}

function buildExpectedOperations(
  resourcesFile: ResourcesFile,
  endpointsFile: EndpointsFile,
): string[] {
  const ops: string[] = [];

  for (const def of Object.values(resourcesFile.resources)) {
    if (def.topLevel === false) {
      continue;
    }
    const base = `/${def.path}`;
    const item = `${base}/{}`;
    ops.push(
      `GET ${base}`,
      `POST ${base}`,
      `GET ${item}`,
      `PATCH ${item}`,
      `PUT ${item}`,
      `DELETE ${item}`,
    );

    for (const nested of Object.values(def.nested ?? {})) {
      const nestedCol = `${item}/${nested.path}`;
      const nestedItem = `${nestedCol}/{}`;
      ops.push(
        `GET ${nestedCol}`,
        `POST ${nestedCol}`,
        `GET ${nestedItem}`,
        `PATCH ${nestedItem}`,
        `PUT ${nestedItem}`,
        `DELETE ${nestedItem}`,
      );
    }

    for (const single of Object.values(def.single ?? {})) {
      const singlePath = `${item}/${single.path}`;
      ops.push(`GET ${singlePath}`, `PATCH ${singlePath}`, `PUT ${singlePath}`);
    }
  }

  for (const [template, decl] of Object.entries(endpointsFile.special)) {
    for (const method of decl.methods) {
      ops.push(`${method} ${template}`);
    }
  }

  return ops.sort();
}

describe('documented endpoints offline contract', () => {
  const endpointsFile = readJson<EndpointsFile>('../../schemas/endpoints.json');
  const resourcesFile = readJson<ResourcesFile>('../../schemas/resources.json');
  const servedTemplates = [...RESOURCE_TEMPLATES, ...Object.keys(endpointsFile.special)];

  it('covers every documented resource and special operation exactly once across 308 entries', () => {
    const expectedOps = buildExpectedOperations(resourcesFile, endpointsFile);
    const actualOps = ENDPOINT_CALLS.map((entry) => `${entry.method} ${entry.template}`);

    expect(ENDPOINT_CALLS).toHaveLength(308);
    expect(new Set(actualOps).size).toBe(actualOps.length);
    expect([...actualOps].sort()).toEqual(expectedOps);

    const actualTemplates = [...new Set(ENDPOINT_CALLS.map((entry) => entry.template))].sort();
    expect(actualTemplates).toEqual([...servedTemplates].sort());
  });

  it('runs all 308 operations through Kong against FakeFetch and matches method and template', async () => {
    for (const entry of ENDPOINT_CALLS) {
      const fake = createFakeFetch();
      if (entry.template === '/metrics') {
        fake.text('kong_datastore_reachable 1\n');
      } else if (entry.template === '/plugins/enabled') {
        fake.json({ enabled_plugins: [] });
      } else if (
        entry.method === 'DELETE' ||
        entry.template.startsWith('/upstreams/{}/targets/{}/')
      ) {
        fake.empty(204);
      } else {
        fake.json({});
      }

      const kong = new Kong({ adminUrl: 'http://localhost:8001', fetch: fake.fetch });
      await entry.call(kong);

      const label = `${entry.method} ${entry.template}`;
      expect(fake.requests, label).toHaveLength(1);
      const req = fake.requests[0]!;
      expect(req.method, label).toBe(entry.method);

      const pathname = new URL(req.url).pathname;
      expect(pathname, label).toMatch(templateToRegex(entry.template));
      expect(
        matchMostLiteralTemplate(pathname, servedTemplates),
        `most-literal template for ${entry.method} ${pathname}`,
      ).toBe(entry.template);
    }
  });
});
