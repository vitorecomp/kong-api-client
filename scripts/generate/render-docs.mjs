// @ts-check

import prettier from 'prettier';
import { renderConstraintsMarkdownSection } from './constraints.mjs';
import {
  escapeMarkdownCell,
  formatLiteral,
  formatMarkdownCode,
  isPlainObject,
  lowerCamel,
  resolvePluginRelativeLinks,
  stableStringify,
} from './escaping.mjs';
import { renderTsValue } from './render-ts.mjs';
import {
  collectNestedOneOfNotes,
  hasNonNullDefault,
  isAbstractOrEmptyRecord,
  isRequiredInInput,
  LABEL_314,
  LABEL_39,
  mergeFieldMaps,
  mergeOneOf,
  renderForeignAcceptedType,
  TARGET_314,
  TARGET_39,
} from './schema.mjs';

/**
 * @typedef {import('prettier').Options} PrettierOptions
 * @typedef {import('./schema.mjs').EntityContext} EntityContext
 * @typedef {import('./schema.mjs').PluginRecord} PluginRecord
 * @typedef {import('./schema.mjs').SchemaFieldDef} SchemaFieldDef
 * @typedef {import('./render-ts.mjs').CoverageGroup} CoverageGroup
 * @typedef {import('./render-ts.mjs').CoverageRow} CoverageRow
 * @typedef {import('./render-ts.mjs').CoverageSection} CoverageSection
 * @typedef {import('./render-ts.mjs').EndpointCoverageData} EndpointCoverageData
 * @typedef {import('./render-ts.mjs').PluginExampleEntry} PluginExampleEntry
 * @typedef {import('./render-ts.mjs').ResourcesJson} ResourcesJson
 */

/**
 * @typedef {Object} EndpointsJson
 * @property {Record<string, { methods: string[]; call: string }>} special
 * @property {Record<string, string>} excluded
 */

/**
 * @typedef {Object} EndpointNotesJson
 * @property {Record<string, string>} [notes]
 */

/**
 * @typedef {Object} DocFieldRow
 * @property {string} field
 * @property {string} type
 * @property {string} required
 * @property {string} defaultVal
 * @property {string} description
 */

/**
 * Formats a schema default value for display in a plugin documentation table cell.
 * @param {unknown} value
 * @returns {string}
 */
export function formatDocDefaultValue(value) {
  if (Array.isArray(value) && value.length > 0 && value.every((item) => isPlainObject(item))) {
    const serialized = JSON.stringify(value);
    if (serialized.length > 100) {
      return `${value.length} default items`;
    }
  }
  if (isPlainObject(value)) {
    const serialized = JSON.stringify(value);
    if (serialized.length > 100) {
      return 'object (see nested defaults)';
    }
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return formatMarkdownCode(formatLiteral(value));
  }
  return formatMarkdownCode(JSON.stringify(value) ?? 'undefined');
}

/**
 * Formats the `Default` cell across Kong 3.9 and Kong Gateway 3.14 definitions.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @returns {string}
 */
export function formatDocDefaultCell(def39, def314) {
  const has39 = hasNonNullDefault(def39);
  const has314 = hasNonNullDefault(def314);
  if (def39 && def314) {
    if (has39 && has314) {
      if (stableStringify(def39.default) === stableStringify(def314.default)) {
        return formatDocDefaultValue(def39.default);
      }
      return `${LABEL_39}: ${formatDocDefaultValue(def39.default)}; ${LABEL_314}: ${formatDocDefaultValue(def314.default)}`;
    }
    if (has39) {
      return `${LABEL_39}: ${formatDocDefaultValue(def39.default)}; ${LABEL_314}: none`;
    }
    if (has314) {
      return `${LABEL_39}: none; ${LABEL_314}: ${formatDocDefaultValue(def314.default)}`;
    }
    return '—';
  }
  if (has39) {
    return formatDocDefaultValue(def39?.default);
  }
  if (has314) {
    return formatDocDefaultValue(def314?.default);
  }
  return '—';
}

/**
 * Formats a documentation type string when both targets share a Kong type (or only one exists).
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {EntityContext} entityContext
 * @returns {string}
 */
export function formatDocTypeSingle(def39, def314, entityContext) {
  const sole = def39 ?? def314;
  if (!sole) {
    return 'unknown';
  }
  const kongType = sole.type;

  switch (kongType) {
    case 'string': {
      const merged = mergeOneOf(def39?.one_of, def314?.one_of);
      if (merged && merged.values.length > 0) {
        return merged.values.map(formatLiteral).join(' | ');
      }
      return 'string';
    }
    case 'integer':
    case 'number': {
      const merged = mergeOneOf(def39?.one_of, def314?.one_of);
      if (merged && merged.values.length > 0) {
        return merged.values.map(formatLiteral).join(' | ');
      }
      return 'number';
    }
    case 'boolean':
      return 'boolean';
    case 'array':
    case 'set': {
      const elem39 = def39?.elements;
      const elem314 = def314?.elements;
      if (!elem39 && !elem314) {
        return 'Array<unknown>';
      }
      return `Array<${formatDocType(elem39, elem314, entityContext)}>`;
    }
    case 'map': {
      const val39 = def39?.values;
      const val314 = def314?.values;
      if (!val39 && !val314) {
        return 'Record<string, unknown>';
      }
      return `Record<string, ${formatDocType(val39, val314, entityContext)}>`;
    }
    case 'foreign': {
      const ref = def39?.reference ?? def314?.reference;
      return renderForeignAcceptedType(ref, entityContext);
    }
    case 'json':
      return 'unknown';
    case 'record': {
      if (isAbstractOrEmptyRecord(def39) && isAbstractOrEmptyRecord(def314)) {
        return 'Record<string, unknown>';
      }
      return 'object';
    }
    default:
      return 'unknown';
  }
}

/**
 * Formats the `Type` column text for a field in a plugin documentation table.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {EntityContext} entityContext
 * @returns {string}
 */
export function formatDocType(def39, def314, entityContext) {
  const type39 = def39?.type;
  const type314 = def314?.type;
  if (type39 && type314 && type39 !== type314) {
    const t39 = formatDocTypeSingle(def39, undefined, entityContext);
    const t314 = formatDocTypeSingle(undefined, def314, entityContext);
    return t39 === t314 ? t39 : `${t39} | ${t314}`;
  }
  return formatDocTypeSingle(def39, def314, entityContext);
}

/**
 * Builds the escaped `Description` cell text for a field in a plugin documentation table.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {{
 *   isShorthand?: boolean;
 *   only39Parent?: boolean;
 *   only314Parent?: boolean;
 *   pluginName?: string | undefined;
 * }} [options]
 * @returns {string}
 */
export function buildDocDescriptionCell(def39, def314, options = {}) {
  const {
    isShorthand = false,
    only39Parent = false,
    only314Parent = false,
    pluginName = undefined,
  } = options;

  // Fields that exist only on 3.14 must have no description, only the target notice.
  if (only314Parent || (!def39 && def314)) {
    return `${LABEL_314} only.`;
  }

  /** @type {string[]} */
  const parts = [];
  if (def39?.description) {
    parts.push(escapeMarkdownCell(resolvePluginRelativeLinks(def39.description, pluginName)));
  }

  if (only39Parent || (def39 && !def314)) {
    parts.push(`${LABEL_39} only.`);
  }

  /** @type {string[]} */
  const oneOfNotes = [];
  collectNestedOneOfNotes(def39, def314, oneOfNotes);
  for (const note of oneOfNotes) {
    parts.push(escapeMarkdownCell(note));
  }

  if (def39?.deprecation) {
    const dep = def39.deprecation;
    if (isPlainObject(dep) && typeof dep.message === 'string' && dep.message.trim()) {
      parts.push(
        `Deprecated: ${escapeMarkdownCell(resolvePluginRelativeLinks(dep.message, pluginName))}`,
      );
    } else {
      parts.push('Deprecated.');
    }
  } else if (isShorthand && def39?.description?.toLowerCase().includes('deprecated')) {
    parts.push('Deprecated.');
  }

  return parts.length > 0
    ? parts
        .map((part, idx) => (idx === parts.length - 1 || /[.!?]$/.test(part) ? part : `${part}.`))
        .join(' ')
    : '—';
}

/**
 * Flattens a record schema into Markdown table rows, recursing into nested records/collections.
 * @param {SchemaFieldDef | undefined} rec39
 * @param {SchemaFieldDef | undefined} rec314
 * @param {string} prefix
 * @param {DocFieldRow[]} rows
 * @param {EntityContext} entityContext
 * @param {{ only39: boolean; only314: boolean; insideSingleTarget: boolean; pluginName: string | undefined }} [parentState]
 * @returns {void}
 */
export function collectDocFieldRows(
  rec39,
  rec314,
  prefix,
  rows,
  entityContext,
  parentState = { only39: false, only314: false, insideSingleTarget: false, pluginName: undefined },
) {
  const regularFields = mergeFieldMaps(rec39?.fields, rec314?.fields);
  const regularNames = new Set(regularFields.map((f) => f.name));

  for (const { name, def39, def314 } of regularFields) {
    const fieldPath = prefix ? `${prefix}${name}` : name;
    const only39 = parentState.only39 || (def39 !== undefined && def314 === undefined);
    const only314 = parentState.only314 || (def39 === undefined && def314 !== undefined);
    const insideSingleTarget = parentState.insideSingleTarget || only39 || only314;

    const required = isRequiredInInput(def39, def314, parentState.insideSingleTarget);
    const typeText = formatDocType(def39, def314, entityContext);
    const defaultText = formatDocDefaultCell(def39, def314);
    const descriptionText = buildDocDescriptionCell(def39, def314, {
      only39Parent: parentState.only39,
      only314Parent: parentState.only314,
      pluginName: parentState.pluginName,
    });

    rows.push({
      field: formatMarkdownCode(fieldPath),
      type: formatMarkdownCode(typeText),
      required: required ? 'Yes' : 'No',
      defaultVal: defaultText,
      description: descriptionText,
    });

    const soleType = (def39 ?? def314)?.type;
    if (
      soleType === 'record' &&
      !(isAbstractOrEmptyRecord(def39) && isAbstractOrEmptyRecord(def314))
    ) {
      collectDocFieldRows(def39, def314, `${fieldPath}.`, rows, entityContext, {
        only39,
        only314,
        insideSingleTarget,
        pluginName: parentState.pluginName,
      });
    } else if (soleType === 'array' || soleType === 'set') {
      const elem39 = def39?.elements;
      const elem314 = def314?.elements;
      const elemType = (elem39 ?? elem314)?.type;
      if (
        elemType === 'record' &&
        !(isAbstractOrEmptyRecord(elem39) && isAbstractOrEmptyRecord(elem314))
      ) {
        collectDocFieldRows(elem39, elem314, `${fieldPath}[].`, rows, entityContext, {
          only39,
          only314,
          insideSingleTarget,
          pluginName: parentState.pluginName,
        });
      }
    } else if (soleType === 'map') {
      const val39 = def39?.values;
      const val314 = def314?.values;
      const valType = (val39 ?? val314)?.type;
      if (
        valType === 'record' &&
        !(isAbstractOrEmptyRecord(val39) && isAbstractOrEmptyRecord(val314))
      ) {
        collectDocFieldRows(val39, val314, `${fieldPath}.*.`, rows, entityContext, {
          only39,
          only314,
          insideSingleTarget,
          pluginName: parentState.pluginName,
        });
      }
    }
  }

  const shorthandFields = mergeFieldMaps(rec39?.shorthand_fields, rec314?.shorthand_fields);
  for (const { name, def39, def314 } of shorthandFields) {
    if (regularNames.has(name)) {
      continue;
    }
    const fieldPath = prefix ? `${prefix}${name}` : name;
    const only39 = parentState.only39 || (def39 !== undefined && def314 === undefined);
    const only314 = parentState.only314 || (def39 === undefined && def314 !== undefined);

    rows.push({
      field: formatMarkdownCode(fieldPath),
      type: formatMarkdownCode(formatDocType(def39, def314, entityContext)),
      required: 'No',
      defaultVal: formatDocDefaultCell(def39, def314),
      description: buildDocDescriptionCell(def39, def314, {
        isShorthand: true,
        only39Parent: parentState.only39 || only39,
        only314Parent: parentState.only314 || only314,
        pluginName: parentState.pluginName,
      }),
    });
  }
}

/**
 * Builds a concise top-of-page note explaining why some table rows omit descriptions
 * (3.14 structure-only recording and/or missing prose in Kong 3.9's schema).
 * @param {readonly DocFieldRow[]} rows
 * @param {string} kongUrl
 * @returns {string}
 */
export function buildMissingDescriptionNote(rows, kongUrl) {
  const has314Only = rows.some((row) => row.description === `${LABEL_314} only.`);
  const hasOmitted = rows.some((row) => row.description === '—');
  if (!has314Only && !hasOmitted) {
    return '';
  }

  let body;
  if (has314Only && hasOmitted) {
    body =
      `Field descriptions come from the open-source Kong 3.9 schema. Fields that exist only on ${LABEL_314} ` +
      `are recorded as structure only, and some Kong 3.9 fields carry no prose; see [Kong's plugin documentation](${kongUrl}) for full details.`;
  } else if (has314Only) {
    body =
      `Field descriptions come from the open-source Kong 3.9 schema; fields that exist only on ${LABEL_314} ` +
      `are recorded as structure only. See [Kong's plugin documentation](${kongUrl}) for full details.`;
  } else {
    body =
      `Field descriptions come from the open-source Kong 3.9 schema, where some fields carry no prose; ` +
      `see [Kong's plugin documentation](${kongUrl}) for full details.`;
  }

  return `> [!NOTE]\n> ${body}\n`;
}

/**
 * Generates the Markdown reference page for a single plugin.
 * @param {PluginRecord} plugin
 * @param {PluginExampleEntry} example
 * @param {EntityContext} entityContext
 * @param {PrettierOptions} prettierConfig
 * @returns {Promise<string>}
 */
export async function generatePluginPageSource(plugin, example, entityContext, prettierConfig) {
  const isGlobalOnly = plugin.scopes.length === 1 && plugin.scopes[0] === 'global';
  /** @type {string[]} */
  const enableOptionsParts = [];
  if (!isGlobalOnly) {
    enableOptionsParts.push("on: { route: 'my-route' }");
  }
  enableOptionsParts.push(`config: ${renderTsValue(example.config)}`);

  const rawExampleTs =
    "import { Kong } from 'kong-api-client';\n\n" +
    "const kong = new Kong({ adminUrl: 'http://localhost:8001' });\n\n" +
    `await kong.plugins.enable(${formatLiteral(plugin.name)}, {\n${enableOptionsParts.join(',\n')},\n});\n`;

  const formattedExampleTs = (
    await prettier.format(rawExampleTs, {
      ...prettierConfig,
      parser: 'typescript',
    })
  ).trimEnd();

  /** @type {DocFieldRow[]} */
  const rows = [];
  collectDocFieldRows(plugin.config39, plugin.config314, '', rows, entityContext, {
    only39: false,
    only314: false,
    insideSingleTarget: false,
    pluginName: plugin.name,
  });

  const tableLines = [
    '| Field | Type | Required | Default | Description |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (row) =>
        `| ${row.field} | ${row.type} | ${row.required} | ${row.defaultVal} | ${row.description} |`,
    ),
  ];

  const kongUrl = `https://developer.konghq.com/plugins/${plugin.name}/`;
  const frontMatterTitle = /[:#[\]{}&*!|>'"%@`]/.test(plugin.title)
    ? JSON.stringify(plugin.title)
    : plugin.title;
  const descriptionNote = buildMissingDescriptionNote(rows, kongUrl);
  const constraintsSection = renderConstraintsMarkdownSection(plugin.constraints);

  const formatProtoList = (/** @type {readonly string[]} */ list) =>
    list.map((p) => `\`${p}\``).join(', ');
  const commonProtocols = new Set(plugin.protocols);
  /** @type {string[]} */
  const protocolExtras = [];
  for (const [target, label] of /** @type {const} */ ([
    [TARGET_39, LABEL_39],
    [TARGET_314, LABEL_314],
  ])) {
    const targetProtocols = plugin.protocolsByTarget[target];
    if (!targetProtocols) {
      continue;
    }
    const extra = targetProtocols.filter((p) => !commonProtocols.has(p));
    if (extra.length > 0) {
      protocolExtras.push(`${label} also: ${formatProtoList(extra)}`);
    }
  }
  const protocolsLine =
    protocolExtras.length > 0
      ? `- **Protocols:** ${formatProtoList(plugin.protocols)} (${protocolExtras.join('; ')})\n\n`
      : `- **Protocols:** ${formatProtoList(plugin.protocols)}\n\n`;

  return (
    `---\ntitle: ${frontMatterTitle}\ngroup: Plugins\ncategory: ${plugin.category}\n---\n\n` +
    `# ${plugin.title} (\`${plugin.name}\`)\n\n` +
    `- **Category:** ${plugin.category}\n` +
    `- **Kong documentation:** [${kongUrl}](${kongUrl})\n` +
    `- **Targets:** ${plugin.targets.map((t) => `\`${t}\``).join(', ')}\n` +
    `- **Scopes:** ${plugin.scopes.map((s) => `\`${s}\``).join(', ')}\n` +
    protocolsLine +
    (descriptionNote ? `${descriptionNote}\n` : '') +
    '## Example\n\n' +
    `\`\`\`ts\n${formattedExampleTs}\n\`\`\`\n\n` +
    '## Configuration fields\n\n' +
    `${tableLines.join('\n')}\n` +
    (constraintsSection ? `\n${constraintsSection}` : '')
  );
}

/**
 * Generates `docs/plugins/index.md`.
 * @param {readonly PluginRecord[]} pluginRecords
 * @returns {string}
 */
export function generatePluginsIndexSource(pluginRecords) {
  /** @type {Map<string, PluginRecord[]>} */
  const byCategory = new Map();
  for (const plugin of pluginRecords) {
    let list = byCategory.get(plugin.category);
    if (!list) {
      list = [];
      byCategory.set(plugin.category, list);
    }
    list.push(plugin);
  }

  /** @type {string[]} */
  const sections = [];
  for (const category of [...byCategory.keys()].sort()) {
    const plugins = byCategory.get(category) ?? [];
    const lines = [
      `## ${category}`,
      '',
      '| Plugin | Name | Scopes | Targets |',
      '| --- | --- | --- | --- |',
    ];
    for (const plugin of plugins) {
      const link = `./${plugin.categorySlug}/${plugin.name}.md`;
      lines.push(
        `| [${plugin.title}](${link}) | \`${plugin.name}\` | ${plugin.scopes.map((s) => `\`${s}\``).join(', ')} | ${plugin.targets.map((t) => `\`${t}\``).join(', ')} |`,
      );
    }
    sections.push(lines.join('\n'));
  }

  return (
    '---\ntitle: All Plugins\ngroup: Plugins\ncategory: Overview\n---\n\n' +
    '# Plugins\n\n' +
    `Reference pages for all ${pluginRecords.length} first-class Kong Gateway plugins supported by \`kong-api-client\`, grouped by category.\n\n` +
    `${sections.join('\n\n')}\n`
  );
}

/**
 * Replaces named path parameters (`{name}`) with `{}`.
 * @param {string} endpoint
 * @returns {string}
 */
export function normalizeEndpointTemplate(endpoint) {
  return endpoint.replace(/\{[^/}]+\}/g, '{}');
}

/**
 * Splits a comma-separated list of special call expressions at top-level parentheses.
 * @param {string} callStr
 * @returns {string[]}
 */
export function splitTopLevelCalls(callStr) {
  /** @type {string[]} */
  const parts = [];
  let current = '';
  let depth = 0;
  /** @type {string | null} */
  let quote = null;

  for (let i = 0; i < callStr.length; i += 1) {
    const ch = callStr[i];
    if (ch === undefined) {
      continue;
    }
    if (quote !== null) {
      current += ch;
      if (ch === '\\' && i + 1 < callStr.length) {
        current += callStr[i + 1] ?? '';
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      const trimmed = current.trim();
      if (!trimmed) {
        throw new Error(`Empty call segment in "${callStr}"`);
      }
      parts.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
}

/**
 * Builds endpoint coverage metadata across regular, special, and excluded endpoints.
 * @param {ResourcesJson} resourcesJson
 * @param {EndpointsJson} endpointsJson
 * @param {EndpointNotesJson} endpointNotesJson
 * @param {readonly string[]} endpoints39
 * @param {readonly string[]} endpoints314
 * @returns {EndpointCoverageData}
 */
export function buildEndpointCoverageData(
  resourcesJson,
  endpointsJson,
  endpointNotesJson,
  endpoints39,
  endpoints314,
) {
  /** @type {Map<string, string>} */
  const recorded39ByNorm = new Map();
  for (const endpoint of endpoints39) {
    recorded39ByNorm.set(normalizeEndpointTemplate(endpoint), endpoint);
  }
  const recorded314NormSet = new Set(endpoints314.map(normalizeEndpointTemplate));

  const notesEntries = endpointNotesJson.notes ?? {};
  /** @type {Set<string>} */
  const usedNoteKeys = new Set();
  /**
   * @param {string} method
   * @param {string} normalized
   * @returns {string | undefined}
   */
  const getNote = (method, normalized) => {
    const opKey = `${method} ${normalized}`;
    if (Object.prototype.hasOwnProperty.call(notesEntries, opKey)) {
      usedNoteKeys.add(opKey);
      return notesEntries[opKey];
    }
    return undefined;
  };

  const resources = resourcesJson.resources;
  /** @type {CoverageSection[]} */
  const resourceSections = [];
  /** @type {Set<string>} */
  const regularEndpoints = new Set();
  let regularOpCount = 0;

  for (const [resourceKey, def] of Object.entries(resources)) {
    if (def.topLevel === false) {
      continue;
    }

    const paramName = lowerCamel(def.type);
    /** @type {CoverageGroup[]} */
    const groups = [];

    const topCollectionPath = `/${def.path}`;
    const topItemDisplay = `/${def.path}/{${paramName}}`;
    const topItemNorm = `/${def.path}/{}`;
    const topReceiver = `kong.${resourceKey}`;
    /** @type {CoverageRow[]} */
    const topRows = [
      {
        endpoint: topCollectionPath,
        normalized: topCollectionPath,
        method: 'GET',
        call: `${topReceiver}.list()`,
        note: getNote('GET', topCollectionPath),
      },
      {
        endpoint: topCollectionPath,
        normalized: topCollectionPath,
        method: 'POST',
        call: `${topReceiver}.create(input)`,
        note: getNote('POST', topCollectionPath),
      },
      {
        endpoint: topItemDisplay,
        normalized: topItemNorm,
        method: 'GET',
        call: `${topReceiver}.get(key)`,
        note: getNote('GET', topItemNorm),
      },
      {
        endpoint: topItemDisplay,
        normalized: topItemNorm,
        method: 'PATCH',
        call: `${topReceiver}.update(key, patch)`,
        note: getNote('PATCH', topItemNorm),
      },
      {
        endpoint: topItemDisplay,
        normalized: topItemNorm,
        method: 'PUT',
        call: `${topReceiver}.upsert(key, input)`,
        note: getNote('PUT', topItemNorm),
      },
      {
        endpoint: topItemDisplay,
        normalized: topItemNorm,
        method: 'DELETE',
        call: `${topReceiver}.delete(key)`,
        note: getNote('DELETE', topItemNorm),
      },
    ];
    groups.push({
      kind: 'collection',
      type: def.type,
      parentParam: null,
      rows: topRows,
    });

    for (const [methodName, nested] of Object.entries(def.nested ?? {})) {
      const child = resources[nested.resource];
      if (!child) {
        throw new Error(`Unknown nested resource "${nested.resource}" on "${resourceKey}"`);
      }
      const childParam = lowerCamel(child.type);
      const colDisplay = `/${def.path}/{${paramName}}/${nested.path}`;
      const colNorm = `/${def.path}/{}/${nested.path}`;
      const itemDisplay = `${colDisplay}/{${childParam}}`;
      const itemNorm = `${colNorm}/{}`;
      const receiver = `kong.${resourceKey}.${methodName}(${paramName})`;

      groups.push({
        kind: 'collection',
        type: child.type,
        parentParam: paramName,
        rows: [
          {
            endpoint: colDisplay,
            normalized: colNorm,
            method: 'GET',
            call: `${receiver}.list()`,
            note: getNote('GET', colNorm),
          },
          {
            endpoint: colDisplay,
            normalized: colNorm,
            method: 'POST',
            call: `${receiver}.create(input)`,
            note: getNote('POST', colNorm),
          },
          {
            endpoint: itemDisplay,
            normalized: itemNorm,
            method: 'GET',
            call: `${receiver}.get(key)`,
            note: getNote('GET', itemNorm),
          },
          {
            endpoint: itemDisplay,
            normalized: itemNorm,
            method: 'PATCH',
            call: `${receiver}.update(key, patch)`,
            note: getNote('PATCH', itemNorm),
          },
          {
            endpoint: itemDisplay,
            normalized: itemNorm,
            method: 'PUT',
            call: `${receiver}.upsert(key, input)`,
            note: getNote('PUT', itemNorm),
          },
          {
            endpoint: itemDisplay,
            normalized: itemNorm,
            method: 'DELETE',
            call: `${receiver}.delete(key)`,
            note: getNote('DELETE', itemNorm),
          },
        ],
      });
    }

    for (const [methodName, single] of Object.entries(def.single ?? {})) {
      const target = resources[single.resource];
      if (!target) {
        throw new Error(`Unknown single resource "${single.resource}" on "${resourceKey}"`);
      }
      const singleDisplay = `/${def.path}/{${paramName}}/${single.path}`;
      const singleNorm = `/${def.path}/{}/${single.path}`;
      const receiver = `kong.${resourceKey}.${methodName}(${paramName})`;

      groups.push({
        kind: 'singleton',
        type: target.type,
        parentParam: paramName,
        rows: [
          {
            endpoint: singleDisplay,
            normalized: singleNorm,
            method: 'GET',
            call: `${receiver}.get()`,
            note: getNote('GET', singleNorm),
          },
          {
            endpoint: singleDisplay,
            normalized: singleNorm,
            method: 'PATCH',
            call: `${receiver}.update(patch)`,
            note: getNote('PATCH', singleNorm),
          },
          {
            endpoint: singleDisplay,
            normalized: singleNorm,
            method: 'PUT',
            call: `${receiver}.upsert(input)`,
            note: getNote('PUT', singleNorm),
          },
        ],
      });
    }

    const sectionRows = groups.flatMap((group) => group.rows);
    for (const row of sectionRows) {
      regularEndpoints.add(row.normalized);
    }
    regularOpCount += sectionRows.length;

    resourceSections.push({
      resourceKey,
      path: def.path,
      groups,
      rows: sectionRows,
    });
  }

  /** @type {CoverageRow[]} */
  const specialRows = [];
  /** @type {Set<string>} */
  const specialEndpoints = new Set();
  for (const [normTemplate, spec] of Object.entries(endpointsJson.special)) {
    const displayPath = recorded39ByNorm.get(normTemplate) ?? normTemplate;
    const calls = splitTopLevelCalls(spec.call);
    if (calls.length !== spec.methods.length) {
      throw new Error(
        `Special endpoint "${normTemplate}" has ${spec.methods.length} methods but ${calls.length} calls in schemas/endpoints.json`,
      );
    }
    specialEndpoints.add(normTemplate);
    for (let i = 0; i < spec.methods.length; i += 1) {
      const method = spec.methods[i];
      const call = calls[i];
      if (method === undefined || call === undefined) {
        continue;
      }
      specialRows.push({
        endpoint: displayPath,
        normalized: normTemplate,
        method,
        call,
        note: getNote(method, normTemplate),
      });
    }
  }

  /** @type {Array<{ endpoint: string; normalized: string; reason: string }>} */
  const excludedRows = [];
  for (const [normTemplate, reason] of Object.entries(endpointsJson.excluded)) {
    const displayPath = recorded39ByNorm.get(normTemplate) ?? normTemplate;
    excludedRows.push({
      endpoint: displayPath,
      normalized: normTemplate,
      reason,
    });
  }

  const unusedNotes = Object.keys(notesEntries).filter((k) => !usedNoteKeys.has(k));
  if (unusedNotes.length > 0) {
    throw new Error(
      `Unused operation notes in schemas/endpoint-notes.json: ${unusedNotes.join(', ')}`,
    );
  }

  const servedEndpoints = new Set([...regularEndpoints, ...specialEndpoints]);
  const servedOn314Count = [...servedEndpoints].filter((ep) => recorded314NormSet.has(ep)).length;

  return {
    resourceSections,
    specialRows,
    excludedRows,
    counts: {
      recorded39Count: endpoints39.length,
      regularEndpointCount: regularEndpoints.size,
      specialEndpointCount: specialEndpoints.size,
      servedEndpointCount: servedEndpoints.size,
      servedOn314Count,
      regularOpCount,
      specialOpCount: specialRows.length,
      totalOpCount: regularOpCount + specialRows.length,
      excludedEndpointCount: excludedRows.length,
    },
  };
}

/**
 * Renders a Markdown table of Admin API operations.
 * @param {readonly CoverageRow[]} rows
 * @returns {string}
 */
export function renderOperationTable(rows) {
  const lines = [
    '| Endpoint | Method | Call | Notes |',
    '| --- | --- | --- | --- |',
    ...rows.map((row) => {
      const noteCell = row.note ? escapeMarkdownCell(row.note) : '—';
      return `| ${formatMarkdownCode(row.endpoint)} | ${formatMarkdownCode(row.method)} | ${formatMarkdownCode(row.call)} | ${noteCell} |`;
    }),
  ];
  return lines.join('\n');
}

/**
 * Generates `docs/endpoints.md`.
 * @param {EndpointCoverageData} coverageData
 * @returns {string}
 */
export function generateEndpointsPageSource(coverageData) {
  const { counts, resourceSections, specialRows, excludedRows } = coverageData;

  const resourceBlocks = resourceSections.map(
    (section) =>
      `### \`kong.${section.resourceKey}\` (\`/${section.path}\`)\n\n${renderOperationTable(section.rows)}`,
  );

  const excludedLines = [
    '| Endpoint | Reason |',
    '| --- | --- |',
    ...excludedRows.map(
      (row) => `| ${formatMarkdownCode(row.endpoint)} | ${escapeMarkdownCell(row.reason)} |`,
    ),
  ];

  return (
    '---\ntitle: Endpoint Coverage\ngroup: Guides\n---\n\n' +
    '# Endpoint Coverage\n\n' +
    `\`kong-api-client\` accounts for all **${counts.recorded39Count}** Admin API endpoints recorded on Kong 3.9: ` +
    `**${counts.servedEndpointCount}** are served through **${counts.totalOpCount}** typed operations ` +
    `(**${counts.regularOpCount}** across **${counts.regularEndpointCount}** regular resource endpoints and ` +
    `**${counts.specialOpCount}** across **${counts.specialEndpointCount}** special endpoints — ` +
    `all **${counts.servedOn314Count}** also present on Kong Gateway 3.14), ` +
    `and **${counts.excludedEndpointCount}** are excluded.\n\n` +
    '## Resources\n\n' +
    `${resourceBlocks.join('\n\n')}\n\n` +
    '## Special endpoints\n\n' +
    `${renderOperationTable(specialRows)}\n\n` +
    '## Excluded endpoints\n\n' +
    `${excludedLines.join('\n')}\n`
  );
}
