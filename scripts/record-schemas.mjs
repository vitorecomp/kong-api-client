#!/usr/bin/env node
// @ts-check
/**
 * Records a running Kong Admin API into schemas/<target>/.
 *
 * Usage:
 *   node scripts/record-schemas.mjs \
 *     --admin-url <url> \
 *     --target <kong-3.9|kong-gateway-3.14> \
 *     [--structure-only] \
 *     [--only-from <dir>] \
 *     [--image <image>] \
 *     [--timeout-ms <ms>]
 *   node scripts/record-schemas.mjs --renormalize
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_TIMEOUT_MS = 15_000;

export const STRUCTURAL_KEYS = new Set([
  'fields',
  'shorthand_fields',
  'type',
  'elements',
  'keys',
  'values',
  'reference',
  'abstract',
  'required',
  'auto',
  'default',
  'one_of',
  'eq',
]);

/**
 * Known schema recording targets and their expected gateway metadata.
 * @type {Record<string, { edition: string; versionPrefix: string; imagePrefix: string; requireStructureOnly: boolean }>}
 */
export const TARGET_SPECS = {
  'kong-3.9': {
    edition: 'community',
    versionPrefix: '3.9.',
    imagePrefix: 'kong',
    requireStructureOnly: false,
  },
  'kong-gateway-3.14': {
    edition: 'enterprise',
    versionPrefix: '3.14.',
    imagePrefix: 'kong/kong-gateway',
    requireStructureOnly: true,
  },
};

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number}
 */
function compareScalars(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  return String(a).localeCompare(String(b), 'en');
}

/**
 * @param {unknown} entry
 * @returns {string}
 */
function fieldEntryName(entry) {
  if (!isPlainObject(entry)) {
    return '';
  }
  const keys = Object.keys(entry);
  return keys[0] ?? '';
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
export function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  /** @type {Record<string, unknown>} */
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    sorted[key] = sortKeysDeep(value[key]);
  }
  return sorted;
}

/**
 * Formats a JSON value with deeply sorted object keys and trailing newline.
 * @param {unknown} data
 * @returns {string}
 */
export function serializeStableJson(data) {
  return `${JSON.stringify(sortKeysDeep(data), null, 2)}\n`;
}

/**
 * Reads and parses a JSON file, including the path if JSON parsing fails.
 * @template [T=unknown]
 * @param {string} filePath
 * @returns {Promise<T>}
 */
async function readJsonFile(filePath) {
  const raw = await readFile(filePath, 'utf8');
  try {
    return /** @type {T} */ (JSON.parse(raw));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse JSON in ${filePath}: ${message}`, { cause: err });
  }
}

/**
 * Normalizes a Kong `entity_checks` array into a deterministic order:
 * - sorts unordered field-name lists (`at_least_one_of`, `only_one_of`,
 *   `mutually_exclusive`, `mutually_required`, `distinct`,
 *   `custom_entity_check.field_sources`, `conditional_at_least_one_of.then_at_least_one_of`)
 * - normalizes `if_match` / `then_match` schema predicates (including `one_of`, `not_one_of`,
 *   and `match_any.patterns`)
 * - sorts the checks array itself by canonical JSON text.
 * @param {readonly unknown[]} checks
 * @returns {unknown[]}
 */
export function normalizeEntityChecks(checks) {
  const listKeys = [
    'at_least_one_of',
    'only_one_of',
    'mutually_exclusive',
    'mutually_required',
    'distinct',
  ];

  const normalized = checks.map((entry) => {
    if (!isPlainObject(entry)) {
      return entry;
    }
    /** @type {Record<string, unknown>} */
    const next = {};
    for (const [key, value] of Object.entries(entry)) {
      if (listKeys.includes(key) && Array.isArray(value)) {
        next[key] = [...value].map(String).sort(compareScalars);
      } else if (key === 'custom_entity_check' && isPlainObject(value)) {
        /** @type {Record<string, unknown>} */
        const custom = { ...value };
        if (Array.isArray(value.field_sources)) {
          custom.field_sources = [...value.field_sources].map(String).sort(compareScalars);
        }
        next[key] = custom;
      } else if (key === 'conditional' && isPlainObject(value)) {
        /** @type {Record<string, unknown>} */
        const cond = { ...value };
        if (isPlainObject(value.if_match)) {
          cond.if_match = normalizeSchemaNode(value.if_match, false, 1);
        }
        if (isPlainObject(value.then_match)) {
          cond.then_match = normalizeSchemaNode(value.then_match, false, 1);
        }
        next[key] = cond;
      } else if (key === 'conditional_at_least_one_of' && isPlainObject(value)) {
        /** @type {Record<string, unknown>} */
        const cond = { ...value };
        if (isPlainObject(value.if_match)) {
          cond.if_match = normalizeSchemaNode(value.if_match, false, 1);
        }
        if (Array.isArray(value.then_at_least_one_of)) {
          cond.then_at_least_one_of = [...value.then_at_least_one_of]
            .map(String)
            .sort(compareScalars);
        }
        next[key] = cond;
      } else {
        next[key] = value;
      }
    }
    return next;
  });

  normalized.sort((a, b) => {
    const ca = JSON.stringify(sortKeysDeep(a));
    const cb = JSON.stringify(sortKeysDeep(b));
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });

  return normalized;
}

/**
 * Normalizes a Kong schema node so repeated recordings against fresh Kong
 * instances produce byte-identical output:
 * - sorts `one_of` and `not_one_of` (Kong builds some of these from Lua hash tables)
 * - sorts `match_any.patterns` in match predicates
 * - normalizes `entity_checks` and sorts nested unordered lists
 * - sorts nested record `fields` and `shorthand_fields` by field name (Kong builds
 *   some nested record field lists such as `upstreams.healthchecks` from Lua hash tables)
 * - when `structureOnly` is true, keeps only the 13 structural keys needed for code
 *   generation and drops all prose, constraints, and metadata.
 * @param {Record<string, unknown>} node
 * @param {boolean} structureOnly
 * @param {number} [depth=0]
 * @returns {Record<string, unknown>}
 */
export function normalizeSchemaNode(node, structureOnly, depth = 0) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (structureOnly && !STRUCTURAL_KEYS.has(key)) {
      continue;
    }
    if ((key === 'fields' || key === 'shorthand_fields') && Array.isArray(value)) {
      const normalized = value.map((entry) => {
        if (!isPlainObject(entry)) {
          return entry;
        }
        /** @type {Record<string, unknown>} */
        const nextEntry = {};
        for (const [fieldName, fieldDef] of Object.entries(entry)) {
          nextEntry[fieldName] = isPlainObject(fieldDef)
            ? normalizeSchemaNode(fieldDef, structureOnly, depth + 1)
            : fieldDef;
        }
        return nextEntry;
      });
      if (depth > 0) {
        normalized.sort((a, b) => fieldEntryName(a).localeCompare(fieldEntryName(b), 'en'));
      }
      out[key] = normalized;
    } else if ((key === 'elements' || key === 'keys' || key === 'values') && isPlainObject(value)) {
      out[key] = normalizeSchemaNode(value, structureOnly, depth + 1);
    } else if ((key === 'one_of' || key === 'not_one_of') && Array.isArray(value)) {
      out[key] = [...value].sort(compareScalars);
    } else if (key === 'match_any' && isPlainObject(value)) {
      /** @type {Record<string, unknown>} */
      const nextMatchAny = { ...value };
      if (Array.isArray(value.patterns)) {
        nextMatchAny.patterns = [...value.patterns].sort(compareScalars);
      }
      out[key] = nextMatchAny;
    } else if (key === 'entity_checks' && Array.isArray(value)) {
      out[key] = normalizeEntityChecks(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Removes startup-random defaults emitted by Kong so recordings are deterministic.
 * Currently only `plugins/session` `config.secret` has a random default generated on
 * every Kong boot (the field has `required: false`).
 * @param {'entity' | 'plugin'} kind
 * @param {string} name
 * @param {Record<string, unknown>} schema
 * @returns {void}
 */
export function stripEphemeralDefaults(kind, name, schema) {
  if (kind !== 'plugin' || name !== 'session' || !Array.isArray(schema.fields)) {
    return;
  }
  for (const entry of schema.fields) {
    if (!isPlainObject(entry) || !isPlainObject(entry.config)) {
      continue;
    }
    const configFields = entry.config.fields;
    if (!Array.isArray(configFields)) {
      continue;
    }
    for (const cfgEntry of configFields) {
      if (isPlainObject(cfgEntry) && isPlainObject(cfgEntry.secret)) {
        delete cfgEntry.secret.default;
      }
    }
  }
}

/**
 * Fetches JSON from `adminUrl + endpointPath` with a hard request timeout.
 * @param {string} adminUrl
 * @param {string} endpointPath
 * @param {{ timeoutMs?: number; fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<unknown>}
 */
export async function fetchJson(adminUrl, endpointPath, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch } = options;
  const url = `${adminUrl}${endpointPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`GET ${url} failed with HTTP ${response.status} ${response.statusText}`);
    }
    return await response.json();
  } catch (err) {
    if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new Error(`GET ${url} timed out after ${timeoutMs}ms`, { cause: err });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extracts and sorts available plugin names from Kong's `GET /` payload.
 * @param {Record<string, unknown>} root
 * @returns {string[]}
 */
export function extractAvailablePlugins(root) {
  const plugins = isPlainObject(root.plugins) ? root.plugins : undefined;
  const available = plugins?.available_on_server;
  if (Array.isArray(available)) {
    return available.map(String).sort();
  }
  if (isPlainObject(available)) {
    return Object.keys(available).sort();
  }
  throw new Error('Could not find plugins.available_on_server in GET / response');
}

/**
 * Validates target name, gateway edition, version, and `--structure-only` safety rules.
 * @param {string} target
 * @param {string} edition
 * @param {string} version
 * @param {boolean} structureOnly
 * @returns {void}
 */
export function validateGatewayTarget(target, edition, version, structureOnly) {
  const spec = Object.prototype.hasOwnProperty.call(TARGET_SPECS, target)
    ? TARGET_SPECS[target]
    : undefined;
  if (!spec) {
    throw new Error(
      `Unknown target "${target}". Expected one of: ${Object.keys(TARGET_SPECS).join(', ')}`,
    );
  }
  if (edition === 'enterprise' && !structureOnly) {
    throw new Error(
      `Refusing to record enterprise gateway (${edition} ${version}) without --structure-only`,
    );
  }
  if (edition !== spec.edition) {
    throw new Error(
      `Expected gateway edition "${spec.edition}" for target "${target}", got "${edition}"`,
    );
  }
  const exactMajorMinor = spec.versionPrefix.slice(0, -1);
  if (version !== exactMajorMinor && !version.startsWith(spec.versionPrefix)) {
    throw new Error(
      `Expected gateway version matching ${spec.versionPrefix}* for target "${target}", got "${version}"`,
    );
  }
  if (spec.requireStructureOnly && !structureOnly) {
    throw new Error(`Target "${target}" requires --structure-only`);
  }
}

/**
 * @param {string} target
 * @param {string} version
 * @returns {string}
 */
function defaultImageForTarget(target, version) {
  const spec = Object.prototype.hasOwnProperty.call(TARGET_SPECS, target)
    ? TARGET_SPECS[target]
    : undefined;
  if (spec) {
    return `${spec.imagePrefix}:${version}`;
  }
  return `${target}:${version}`;
}

/**
 * Re-normalizes committed Kong 3.9 schema recordings offline using `normalizeSchemaNode`
 * and `stripEphemeralDefaults` (3.14 is structure-only and has no `entity_checks`).
 * @param {string} [repoRoot]
 * @returns {Promise<{ updatedFiles: number; totalFiles: number }>}
 */
export async function renormalizeCommittedSchemas(repoRoot = REPO_ROOT) {
  const targetDir = path.join(repoRoot, 'schemas', 'kong-3.9');
  let updatedFiles = 0;
  let totalFiles = 0;

  for (const [subDir, kind] of /** @type {const} */ ([
    ['entities', 'entity'],
    ['plugins', 'plugin'],
  ])) {
    const dir = path.join(targetDir, subDir);
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      totalFiles += 1;
      const name = file.slice(0, -'.json'.length);
      const filePath = path.join(dir, file);
      const originalText = await readFile(filePath, 'utf8');
      const parsed = await readJsonFile(filePath);
      if (!isPlainObject(parsed)) {
        throw new Error(`Expected JSON object in ${filePath}`);
      }
      const normalized = normalizeSchemaNode(parsed, false);
      stripEphemeralDefaults(kind, name, normalized);
      const nextText = serializeStableJson(normalized);
      if (nextText !== originalText) {
        await writeFile(filePath, nextText, 'utf8');
        updatedFiles += 1;
      }
    }
  }

  return { updatedFiles, totalFiles };
}

/**
 * @typedef {Object} RecordSchemasOptions
 * @property {string} adminUrl
 * @property {string} target
 * @property {boolean} [structureOnly]
 * @property {string | undefined} [onlyFrom]
 * @property {string | undefined} [image]
 * @property {string} [repoRoot]
 * @property {number} [timeoutMs]
 * @property {typeof fetch} [fetchImpl]
 */

/**
 * Fetches all schemas and metadata into memory, validates target/edition/version rules,
 * and replaces `schemas/<target>/` only after every request and serialization succeeds.
 * @param {RecordSchemasOptions} options
 * @returns {Promise<{ target: string; edition: string; version: string; endpointsCount: number; entitiesCount: number; pluginsCount: number }>}
 */
export async function recordSchemas(options) {
  const {
    adminUrl: rawAdminUrl,
    target,
    structureOnly = false,
    onlyFrom,
    image,
    repoRoot = REPO_ROOT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
  } = options;

  const adminUrl = rawAdminUrl.replace(/\/+$/, '');
  const spec = Object.prototype.hasOwnProperty.call(TARGET_SPECS, target)
    ? TARGET_SPECS[target]
    : undefined;
  if (!spec) {
    throw new Error(
      `Unknown target "${target}". Expected one of: ${Object.keys(TARGET_SPECS).join(', ')}`,
    );
  }
  if (spec.requireStructureOnly && !structureOnly) {
    throw new Error(`Target "${target}" requires --structure-only`);
  }

  const outDir = path.join(repoRoot, 'schemas', target);
  const resourcesJson = /** @type {{ resources: Record<string, { entity: string }> }} */ (
    await readJsonFile(path.join(repoRoot, 'schemas', 'resources.json'))
  );
  const entityNames = [
    ...new Set(Object.values(resourcesJson.resources).map((resource) => resource.entity)),
  ].sort();

  const fetchOpts = { timeoutMs, fetchImpl };
  const rootRaw = await fetchJson(adminUrl, '/', fetchOpts);
  if (!isPlainObject(rootRaw)) {
    throw new Error('GET / response was not a JSON object');
  }
  const version = String(rootRaw.version ?? '');
  const edition = String(rootRaw.edition ?? '');
  if (!version || !edition) {
    throw new Error('GET / response did not contain version and edition');
  }

  validateGatewayTarget(target, edition, version, structureOnly);

  const availablePlugins = extractAvailablePlugins(rootRaw);
  const availablePluginSet = new Set(availablePlugins);

  const endpointsRaw = await fetchJson(adminUrl, '/endpoints', fetchOpts);
  if (!isPlainObject(endpointsRaw) || !Array.isArray(endpointsRaw.data)) {
    throw new Error('GET /endpoints response did not contain a data array');
  }
  const liveEndpoints = endpointsRaw.data.map(String).sort();

  let endpointsToWrite = liveEndpoints;
  let pluginsToRecord = availablePlugins;
  /** @type {number | undefined} */
  let otherEndpointsCount;

  if (onlyFrom) {
    const baseEndpoints = /** @type {string[]} */ (
      await readJsonFile(path.join(onlyFrom, 'endpoints.json'))
    );
    const baseEndpointSet = new Set(baseEndpoints);
    endpointsToWrite = liveEndpoints.filter((ep) => baseEndpointSet.has(ep));
    otherEndpointsCount = liveEndpoints.length - endpointsToWrite.length;

    const basePluginFiles = await readdir(path.join(onlyFrom, 'plugins'));
    pluginsToRecord = basePluginFiles
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.slice(0, -'.json'.length))
      .sort();

    const missingPlugins = pluginsToRecord.filter((name) => !availablePluginSet.has(name));
    if (missingPlugins.length > 0) {
      throw new Error(
        `Target ${target} is missing plugins present in ${onlyFrom}: ${missingPlugins.join(', ')}`,
      );
    }
  }

  /** @type {Record<string, unknown>} */
  const info = {
    edition,
    image: image ?? defaultImageForTarget(target, version),
    target,
    version,
  };
  if (otherEndpointsCount !== undefined) {
    info.other_endpoints = otherEndpointsCount;
  }

  /** @type {Array<{ relPath: string; content: string }>} */
  const stagedFiles = [
    { relPath: 'info.json', content: serializeStableJson(info) },
    { relPath: 'endpoints.json', content: serializeStableJson(endpointsToWrite) },
  ];

  // Fetch, normalize, and serialize every entity and plugin into memory before touching disk.
  for (const entity of entityNames) {
    const schema = await fetchJson(adminUrl, `/schemas/${encodeURIComponent(entity)}`, fetchOpts);
    if (!isPlainObject(schema)) {
      throw new Error(`Schema for entity "${entity}" was not a JSON object`);
    }
    const normalized = normalizeSchemaNode(schema, structureOnly);
    stripEphemeralDefaults('entity', entity, normalized);
    stagedFiles.push({
      relPath: path.join('entities', `${entity}.json`),
      content: serializeStableJson(normalized),
    });
  }

  for (const plugin of pluginsToRecord) {
    const schema = await fetchJson(
      adminUrl,
      `/schemas/plugins/${encodeURIComponent(plugin)}`,
      fetchOpts,
    );
    if (!isPlainObject(schema)) {
      throw new Error(`Schema for plugin "${plugin}" was not a JSON object`);
    }
    const normalized = normalizeSchemaNode(schema, structureOnly);
    stripEphemeralDefaults('plugin', plugin, normalized);
    stagedFiles.push({
      relPath: path.join('plugins', `${plugin}.json`),
      content: serializeStableJson(normalized),
    });
  }

  const entitiesDir = path.join(outDir, 'entities');
  const pluginsDir = path.join(outDir, 'plugins');
  await rm(entitiesDir, { recursive: true, force: true });
  await rm(pluginsDir, { recursive: true, force: true });
  await mkdir(entitiesDir, { recursive: true });
  await mkdir(pluginsDir, { recursive: true });

  for (const file of stagedFiles) {
    const absPath = path.join(outDir, file.relPath);
    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, file.content, 'utf8');
  }

  return {
    target,
    edition,
    version,
    endpointsCount: endpointsToWrite.length,
    entitiesCount: entityNames.length,
    pluginsCount: pluginsToRecord.length,
  };
}

/**
 * Parses CLI arguments for the schema recorder.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'admin-url': { type: 'string' },
      target: { type: 'string' },
      'structure-only': { type: 'boolean', default: false },
      'only-from': { type: 'string' },
      image: { type: 'string' },
      'timeout-ms': { type: 'string' },
      renormalize: { type: 'boolean', default: false },
    },
    strict: true,
  });

  if (values.renormalize) {
    return { renormalize: true };
  }

  if (!values['admin-url'] || !values.target) {
    throw new Error(
      'Usage: node scripts/record-schemas.mjs --admin-url <url> --target <kong-3.9|kong-gateway-3.14> [--structure-only] [--only-from <dir>] [--image <image>] [--timeout-ms <ms>] | --renormalize',
    );
  }

  if (!Object.prototype.hasOwnProperty.call(TARGET_SPECS, values.target)) {
    throw new Error(
      `Unknown target "${values.target}". Expected one of: ${Object.keys(TARGET_SPECS).join(', ')}`,
    );
  }

  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (values['timeout-ms'] !== undefined) {
    const parsed = Number(values['timeout-ms']);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(`Invalid --timeout-ms value "${values['timeout-ms']}"`);
    }
    timeoutMs = parsed;
  }

  return {
    renormalize: false,
    adminUrl: values['admin-url'].replace(/\/+$/, ''),
    target: values.target,
    structureOnly: Boolean(values['structure-only']),
    onlyFrom: values['only-from'] ? path.resolve(process.cwd(), values['only-from']) : undefined,
    image: values.image,
    timeoutMs,
  };
}

/**
 * CLI entry point.
 * @param {string[]} [argv]
 * @returns {Promise<void>}
 */
export async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  if (args.renormalize) {
    const result = await renormalizeCommittedSchemas(REPO_ROOT);
    console.log(
      `Re-normalized ${result.totalFiles} kong-3.9 schema files (${result.updatedFiles} updated).`,
    );
    return;
  }

  if (!args.adminUrl || !args.target) {
    throw new Error('Missing --admin-url or --target');
  }

  const result = await recordSchemas({
    adminUrl: args.adminUrl,
    target: args.target,
    structureOnly: args.structureOnly,
    onlyFrom: args.onlyFrom,
    image: args.image,
    repoRoot: REPO_ROOT,
    timeoutMs: args.timeoutMs,
  });

  console.log(
    `Recorded ${result.target} (${result.edition} ${result.version}): ${result.endpointsCount} endpoints, ${result.entitiesCount} entities, ${result.pluginsCount} plugins`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
