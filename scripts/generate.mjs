#!/usr/bin/env node
// @ts-check
/**
 * Generates TypeScript types, metadata, resource classes, typed plugin examples,
 * and plugin reference documentation from recorded Kong Admin API schemas.
 *
 * Usage:
 *   node scripts/generate.mjs          # write generated files
 *   node scripts/generate.mjs --check  # verify committed files are up to date
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import {
  listFilesRecursive,
  loadEntityContext,
  loadPluginRecords,
  readJson,
} from './generate/io.mjs';
import {
  buildEndpointCoverageData,
  generateEndpointsPageSource,
  generatePluginPageSource,
  generatePluginsIndexSource,
} from './generate/render-docs.mjs';
import {
  generateEndpointCallsSource,
  generateEntitiesSource,
  generateMetaSource,
  generatePluginExamplesSource,
  generatePluginsSource,
  generateResourcesSource,
} from './generate/render-ts.mjs';
import { TARGET_314, TARGET_39 } from './generate/schema.mjs';

export {
  extractEntityConstraints,
  extractPluginConstraints,
  formatEntityCheck,
  formatInterfaceJsDocWithConstraints,
  renderConstraintsMarkdownSection,
} from './generate/constraints.mjs';
export {
  capitalize,
  escapeJsDoc,
  escapeMarkdownCell,
  formatDefaultValue,
  formatJsDoc,
  formatLiteral,
  formatMarkdownCode,
  formatPropName,
  isPlainObject,
  lowerCamel,
  pluginConfigInterfaceName,
  resolvePluginRelativeLinks,
  resourceClassName,
  slugifyCategory,
  stableStringify,
} from './generate/escaping.mjs';
export {
  listFilesRecursive,
  listJsonNames,
  loadEntityContext,
  loadPluginRecords,
  readJson,
  readJsonIfExists,
} from './generate/io.mjs';
export {
  buildEndpointCoverageData,
  buildDocDescriptionCell,
  buildMissingDescriptionNote,
  collectDocFieldRows,
  formatDocDefaultCell,
  formatDocDefaultValue,
  formatDocType,
  formatDocTypeSingle,
  generateEndpointsPageSource,
  generatePluginPageSource,
  generatePluginsIndexSource,
  normalizeEndpointTemplate,
  renderOperationTable,
  splitTopLevelCalls,
} from './generate/render-docs.mjs';
export {
  GENERATED_BANNER,
  generateEndpointCallsSource,
  generateEntitiesSource,
  generateMetaSource,
  generatePluginExamplesSource,
  generatePluginsSource,
  generateResourcesSource,
  renderTsValue,
} from './generate/render-ts.mjs';
export {
  buildFieldJsDocLines,
  collectNestedOneOfNotes,
  collectSchemaPathsByType,
  ENTITY_INPUT_OVERRIDES,
  extractPluginProtocolDetails,
  extractPluginProtocols,
  extractPluginScopes,
  fieldsArrayToMap,
  findForeignFieldsReferencing,
  hasNonNullDefault,
  isAbstractOrEmptyRecord,
  isAutoEverywhere,
  isRequiredEverywhere,
  isRequiredInInput,
  LABEL_314,
  LABEL_39,
  mergeFieldMaps,
  mergeOneOf,
  renderForeignAcceptedType,
  renderRecordMembers,
  renderSingleType,
  renderType,
  TARGET_314,
  TARGET_39,
  withNullable,
} from './generate/schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * @typedef {import('prettier').Options} PrettierOptions
 * @typedef {import('./generate/schema.mjs').EntityContext} EntityContext
 * @typedef {import('./generate/schema.mjs').PluginRecord} PluginRecord
 * @typedef {import('./generate/schema.mjs').SchemaFieldDef} SchemaFieldDef
 * @typedef {import('./generate/render-docs.mjs').EndpointsJson} EndpointsJson
 * @typedef {import('./generate/render-docs.mjs').EndpointNotesJson} EndpointNotesJson
 * @typedef {import('./generate/render-ts.mjs').PluginExamplesJson} PluginExamplesJson
 * @typedef {import('./generate/render-ts.mjs').ResourcesJson} ResourcesJson
 */

/**
 * @typedef {Object} GenerateOptions
 * @property {string} [repoRoot]
 * @property {boolean} [checkOnly]
 * @property {(raw: string, absPath: string, prettierConfig: PrettierOptions) => Promise<string>} [formatOutput]
 */

/**
 * @typedef {Object} GenerateResult
 * @property {number} totalFiles
 * @property {string[]} mismatched
 * @property {string[]} staleDocFiles
 */

/**
 * Renders and formats all generated files in memory before checking or writing to disk.
 * @param {GenerateOptions} [options]
 * @returns {Promise<GenerateResult>}
 */
export async function runGenerate(options = {}) {
  const {
    repoRoot = REPO_ROOT,
    checkOnly = false,
    formatOutput = (raw, absPath, prettierConfig) =>
      prettier.format(raw, {
        ...prettierConfig,
        filepath: absPath,
      }),
  } = options;

  const prettierConfig = /** @type {PrettierOptions} */ (
    await readJson(path.join(repoRoot, '.prettierrc.json'))
  );
  const resourcesJson = /** @type {ResourcesJson} */ (
    await readJson(path.join(repoRoot, 'schemas', 'resources.json'))
  );
  const endpointsJson = /** @type {EndpointsJson} */ (
    await readJson(path.join(repoRoot, 'schemas', 'endpoints.json'))
  );
  const endpointNotesJson = /** @type {EndpointNotesJson} */ (
    await readJson(path.join(repoRoot, 'schemas', 'endpoint-notes.json'))
  );
  const endpoints39 = /** @type {string[]} */ (
    await readJson(path.join(repoRoot, 'schemas', TARGET_39, 'endpoints.json'))
  );
  const endpoints314 = /** @type {string[]} */ (
    await readJson(path.join(repoRoot, 'schemas', TARGET_314, 'endpoints.json'))
  );
  const examplesJson = /** @type {PluginExamplesJson} */ (
    await readJson(path.join(repoRoot, 'schemas', 'plugin-examples.json'))
  );

  const entityContext = await loadEntityContext(repoRoot, resourcesJson);
  const pluginRecords = await loadPluginRecords(repoRoot);
  const endpointCoverage = buildEndpointCoverageData(
    resourcesJson,
    endpointsJson,
    endpointNotesJson,
    endpoints39,
    endpoints314,
  );

  /** @type {Array<{ relPath: string; raw: string }>} */
  const outputs = [
    {
      relPath: 'src/generated/plugins.ts',
      raw: generatePluginsSource(pluginRecords, entityContext),
    },
    {
      relPath: 'src/generated/entities.ts',
      raw: generateEntitiesSource(resourcesJson, entityContext),
    },
    {
      relPath: 'src/generated/resources.ts',
      raw: generateResourcesSource(resourcesJson, entityContext),
    },
    {
      relPath: 'src/generated/meta.ts',
      raw: generateMetaSource(resourcesJson, entityContext, pluginRecords),
    },
    {
      relPath: 'test/support/plugin-examples.ts',
      raw: generatePluginExamplesSource(examplesJson, pluginRecords),
    },
    {
      relPath: 'test/support/endpoint-calls.ts',
      raw: generateEndpointCallsSource(endpointCoverage, resourcesJson, entityContext),
    },
    {
      relPath: 'docs/endpoints.md',
      raw: generateEndpointsPageSource(endpointCoverage),
    },
    {
      relPath: 'docs/plugins/index.md',
      raw: generatePluginsIndexSource(pluginRecords),
    },
  ];

  for (const plugin of pluginRecords) {
    const example = examplesJson.plugins[plugin.name];
    if (!example) {
      throw new Error(`Plugin "${plugin.name}" is missing from schemas/plugin-examples.json`);
    }
    outputs.push({
      relPath: `docs/plugins/${plugin.categorySlug}/${plugin.name}.md`,
      raw: await generatePluginPageSource(plugin, example, entityContext, prettierConfig),
    });
  }

  // Format every rendered file in memory before reading/writing any target file on disk.
  /** @type {Array<{ relPath: string; absPath: string; content: string }>} */
  const formattedOutputs = [];
  for (const item of outputs) {
    const absPath = path.join(repoRoot, item.relPath);
    const content = await formatOutput(item.raw, absPath, prettierConfig);
    formattedOutputs.push({ relPath: item.relPath, absPath, content });
  }

  const expectedDocPaths = new Set(
    formattedOutputs
      .filter((item) => item.relPath.startsWith('docs/plugins/'))
      .map((item) => item.relPath),
  );
  const existingDocFiles = (await listFilesRecursive(path.join(repoRoot, 'docs', 'plugins'))).map(
    (rel) => `docs/plugins/${rel}`,
  );
  const staleDocFiles = existingDocFiles.filter((rel) => !expectedDocPaths.has(rel));

  /** @type {string[]} */
  const mismatched = [];
  if (checkOnly) {
    for (const item of formattedOutputs) {
      /** @type {string | null} */
      let existing = null;
      try {
        existing = await readFile(item.absPath, 'utf8');
      } catch (err) {
        if (!(err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT')) {
          throw err;
        }
      }
      if (existing !== item.content) {
        mismatched.push(item.relPath);
      }
    }
    return {
      totalFiles: formattedOutputs.length,
      mismatched,
      staleDocFiles,
    };
  }

  for (const item of formattedOutputs) {
    await mkdir(path.dirname(item.absPath), { recursive: true });
    await writeFile(item.absPath, item.content, 'utf8');
  }
  for (const stale of staleDocFiles) {
    await rm(path.join(repoRoot, stale), { force: true });
  }

  return {
    totalFiles: formattedOutputs.length,
    mismatched,
    staleDocFiles,
  };
}

/**
 * CLI entry point.
 * @param {readonly string[]} [argv]
 * @returns {Promise<void>}
 */
export async function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes('--check');
  const unknownArgs = argv.filter((arg) => arg !== '--check');
  if (unknownArgs.length > 0) {
    throw new Error(`Unknown arguments: ${unknownArgs.join(', ')}`);
  }

  const result = await runGenerate({ repoRoot: REPO_ROOT, checkOnly });

  if (checkOnly) {
    const problems = [
      ...result.mismatched,
      ...result.staleDocFiles.map((rel) => `${rel} (unexpected file)`),
    ];
    if (problems.length > 0) {
      console.error('Generated files are out of date:');
      for (const relPath of problems) {
        console.error(`  - ${relPath}`);
      }
      process.exitCode = 1;
      return;
    }
    console.log(`Generated files are up to date (${result.totalFiles} files).`);
  } else {
    console.log(`Generated ${result.totalFiles} files.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
