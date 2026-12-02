// @ts-check

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { extractPluginConstraints } from './constraints.mjs';
import { slugifyCategory } from './escaping.mjs';
import {
  extractPluginProtocolDetails,
  extractPluginScopes,
  fieldsArrayToMap,
  isRequiredInInput,
  TARGET_314,
  TARGET_39,
} from './schema.mjs';

/**
 * @typedef {import('./schema.mjs').EntityContext} EntityContext
 * @typedef {import('./schema.mjs').PluginRecord} PluginRecord
 * @typedef {import('./schema.mjs').SchemaFieldDef} SchemaFieldDef
 * @typedef {import('./render-ts.mjs').ResourcesJson} ResourcesJson
 */

/**
 * @typedef {Object} PluginCategoriesJson
 * @property {Record<string, { category: string; title: string }>} plugins
 */

/**
 * Reads and parses a JSON file, naming the file path if parsing fails.
 * @template [T=unknown]
 * @param {string} filePath
 * @returns {Promise<T>}
 */
export async function readJson(filePath) {
  const raw = await readFile(filePath, 'utf8');
  try {
    return /** @type {T} */ (JSON.parse(raw));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse JSON in ${filePath}: ${message}`, { cause: err });
  }
}

/**
 * Reads and parses a JSON file if it exists, returning `undefined` on `ENOENT`.
 * Still throws with the file path if the file exists and contains invalid JSON.
 * @template [T=unknown]
 * @param {string} filePath
 * @returns {Promise<T | undefined>}
 */
export async function readJsonIfExists(filePath) {
  try {
    return await readJson(filePath);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return undefined;
    }
    throw err;
  }
}

/**
 * Lists sorted `.json` basenames in `dirPath`.
 * @param {string} dirPath
 * @returns {Promise<string[]>}
 */
export async function listJsonNames(dirPath) {
  const entries = await readdir(dirPath);
  return entries
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .sort();
}

/**
 * Recursively lists sorted relative file paths under `dirPath`.
 * @param {string} dirPath
 * @param {string} [prefix='']
 * @returns {Promise<string[]>}
 */
export async function listFilesRecursive(dirPath, prefix = '') {
  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
  /** @type {string[]} */
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(path.join(dirPath, entry.name), rel)));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files.sort();
}

/**
 * Loads entity schemas for both targets and detects entities with unique `name` keys.
 * @param {string} repoRoot
 * @param {ResourcesJson} resourcesJson
 * @returns {Promise<EntityContext>}
 */
export async function loadEntityContext(repoRoot, resourcesJson) {
  const dir39 = path.join(repoRoot, 'schemas', TARGET_39, 'entities');
  const dir314 = path.join(repoRoot, 'schemas', TARGET_314, 'entities');

  const entityNames = new Set([
    ...(await listJsonNames(dir39)),
    ...(await listJsonNames(dir314)),
    ...Object.values(resourcesJson.resources).map((r) => r.entity),
  ]);

  /** @type {Map<string, SchemaFieldDef>} */
  const schemas39 = new Map();
  /** @type {Map<string, SchemaFieldDef>} */
  const schemas314 = new Map();
  /** @type {Set<string>} */
  const uniqueNameEntities = new Set();

  for (const entity of [...entityNames].sort()) {
    const s39 = /** @type {SchemaFieldDef | undefined} */ (
      await readJsonIfExists(path.join(dir39, `${entity}.json`))
    );
    const s314 = /** @type {SchemaFieldDef | undefined} */ (
      await readJsonIfExists(path.join(dir314, `${entity}.json`))
    );
    if (s39) {
      schemas39.set(entity, s39);
    }
    if (s314) {
      schemas314.set(entity, s314);
    }
    if (!s39 && !s314) {
      continue;
    }

    // Read `unique` from the kong-3.9 recording (structure-only 3.14 omits `unique`).
    const name39 = s39 ? fieldsArrayToMap(s39.fields).get('name') : undefined;
    if (name39?.unique === true) {
      uniqueNameEntities.add(entity);
    }
  }

  return { schemas39, schemas314, uniqueNameEntities };
}

/**
 * Loads recorded plugin schemas and category metadata for all first-class plugins.
 * @param {string} repoRoot
 * @returns {Promise<PluginRecord[]>}
 */
export async function loadPluginRecords(repoRoot) {
  const categoriesJson = /** @type {PluginCategoriesJson} */ (
    await readJson(path.join(repoRoot, 'schemas', 'plugin-categories.json'))
  );
  const dir39 = path.join(repoRoot, 'schemas', TARGET_39, 'plugins');
  const dir314 = path.join(repoRoot, 'schemas', TARGET_314, 'plugins');

  const names39 = await listJsonNames(dir39);
  const names314Set = new Set(await listJsonNames(dir314));
  const pluginNames = [...new Set([...names39, ...names314Set])].sort();

  /** @type {PluginRecord[]} */
  const records = [];
  for (const name of pluginNames) {
    const schema39 = /** @type {SchemaFieldDef | undefined} */ (
      await readJsonIfExists(path.join(dir39, `${name}.json`))
    );
    const schema314 = /** @type {SchemaFieldDef | undefined} */ (
      await readJsonIfExists(path.join(dir314, `${name}.json`))
    );
    const meta = categoriesJson.plugins[name];
    if (!meta) {
      throw new Error(`Plugin "${name}" is missing from schemas/plugin-categories.json`);
    }
    /** @type {string[]} */
    const targets = [];
    if (schema39) {
      targets.push(TARGET_39);
    }
    if (schema314) {
      targets.push(TARGET_314);
    }
    const config39 = fieldsArrayToMap(schema39?.fields).get('config');
    const config314 = fieldsArrayToMap(schema314?.fields).get('config');
    const { protocols, protocolsByTarget } = extractPluginProtocolDetails(schema39, schema314);
    records.push({
      name,
      category: meta.category,
      categorySlug: slugifyCategory(meta.category),
      title: meta.title,
      targets,
      scopes: extractPluginScopes(schema39, schema314),
      protocols,
      protocolsByTarget,
      requiresConfig: isRequiredInInput(config39, config314, targets.length === 1),
      config39,
      config314,
      constraints: extractPluginConstraints(schema39),
    });
  }

  return records;
}
