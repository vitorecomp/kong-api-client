import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLUGINS, type PluginName } from '../../src/generated/plugins.js';

interface PluginCategoryEntry {
  category: string;
  title: string;
}

interface PluginCategoriesFile {
  plugins: Record<string, PluginCategoryEntry>;
}

interface RecordingInfo {
  target: string;
  image: string;
  version: string;
  edition: string;
  other_endpoints?: number;
}

const FORBIDDEN_METADATA_KEYS = new Set([
  'description',
  'err',
  'examples',
  'deprecation',
  'entity_checks',
  'supported_partials',
]);

function readJson<T>(relativePath: string): T {
  const raw = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  return JSON.parse(raw) as T;
}

function listJsonBasenames(relativeDir: string): string[] {
  return readdirSync(new URL(relativeDir, import.meta.url))
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .sort();
}

function pluginConfigInterfaceName(pluginName: string): string {
  return (
    pluginName
      .split('-')
      .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ''))
      .join('') + 'Config'
  );
}

function findForbiddenMetadataKeys(value: unknown, path: string, inFieldsEntry = false): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      findForbiddenMetadataKeys(item, `${path}[${index}]`, false),
    );
  }
  if (value === null || typeof value !== 'object') {
    return [];
  }

  const hits: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (inFieldsEntry) {
      // Keys inside a `fields` / `shorthand_fields` single-entry object are API field names
      // (for example the Vault entity's `description` field), not schema metadata keys.
      hits.push(...findForbiddenMetadataKeys(child, `${path}.${key}`, false));
      continue;
    }

    if (FORBIDDEN_METADATA_KEYS.has(key)) {
      hits.push(`${path}.${key}`);
    }

    if ((key === 'fields' || key === 'shorthand_fields') && Array.isArray(child)) {
      for (let i = 0; i < child.length; i += 1) {
        hits.push(...findForbiddenMetadataKeys(child[i], `${path}.${key}[${i}]`, true));
      }
    } else {
      hits.push(...findForbiddenMetadataKeys(child, `${path}.${key}`, false));
    }
  }
  return hits;
}

describe('recorded schemas and generated plugins contract', () => {
  const plugins39 = listJsonBasenames('../../schemas/kong-3.9/plugins/');
  const plugins314 = listJsonBasenames('../../schemas/kong-gateway-3.14/plugins/');
  const entities39 = listJsonBasenames('../../schemas/kong-3.9/entities/');
  const entities314 = listJsonBasenames('../../schemas/kong-gateway-3.14/entities/');

  it('gives every plugin in schemas/kong-3.9/plugins a category and a generated config type', () => {
    const categoriesFile = readJson<PluginCategoriesFile>('../../schemas/plugin-categories.json');
    const generatedPluginsSource = readFileSync(
      new URL('../../src/generated/plugins.ts', import.meta.url),
      'utf8',
    );

    expect(plugins39).toHaveLength(45);
    expect(Object.keys(PLUGINS).sort()).toEqual(plugins39);

    for (const pluginName of plugins39) {
      const declared = categoriesFile.plugins[pluginName];
      expect(declared, `missing category for ${pluginName}`).toBeDefined();
      expect(declared!.category.trim().length).toBeGreaterThan(0);
      expect(declared!.title.trim().length).toBeGreaterThan(0);

      const info = PLUGINS[pluginName as PluginName];
      expect(info.category).toBe(declared!.category);
      expect(info.title).toBe(declared!.title);
      expect(info.targets).toContain('kong-3.9');
      expect(info.scopes.length).toBeGreaterThan(0);
      expect(info.protocols.length).toBeGreaterThan(0);

      const ifaceName = pluginConfigInterfaceName(pluginName);
      expect(generatedPluginsSource).toContain(`export interface ${ifaceName}`);
    }
  });

  it('keeps kong-gateway-3.14 restricted to the exact 45 plugins and 21 entities of kong-3.9', () => {
    expect(entities39).toHaveLength(21);
    expect(entities314).toEqual(entities39);
    expect(plugins314).toEqual(plugins39);
  });

  it('strips all prose and disallowed metadata keys from schemas/kong-gateway-3.14', () => {
    const violations: string[] = [];

    for (const entity of entities314) {
      const schema = readJson<unknown>(`../../schemas/kong-gateway-3.14/entities/${entity}.json`);
      violations.push(...findForbiddenMetadataKeys(schema, `entities/${entity}.json`));
    }

    for (const plugin of plugins314) {
      const schema = readJson<unknown>(`../../schemas/kong-gateway-3.14/plugins/${plugin}.json`);
      violations.push(...findForbiddenMetadataKeys(schema, `plugins/${plugin}.json`));
    }

    expect(violations).toEqual([]);
  });

  it('stores only non-environmental metadata in info.json for both targets', () => {
    const info39 = readJson<RecordingInfo>('../../schemas/kong-3.9/info.json');
    const info314 = readJson<RecordingInfo>('../../schemas/kong-gateway-3.14/info.json');

    expect(Object.keys(info39).sort()).toEqual(['edition', 'image', 'target', 'version']);
    expect(info39.target).toBe('kong-3.9');
    expect(info39.edition).toBe('community');

    expect(Object.keys(info314).sort()).toEqual([
      'edition',
      'image',
      'other_endpoints',
      'target',
      'version',
    ]);
    expect(info314.target).toBe('kong-gateway-3.14');
    expect(info314.edition).toBe('enterprise');
    expect(typeof info314.other_endpoints).toBe('number');
    expect(info314.other_endpoints).toBeGreaterThan(0);
  });
});
