// @ts-check

import {
  escapeJsDoc,
  formatDefaultValue,
  formatJsDoc,
  formatLiteral,
  formatPropName,
  isPlainObject,
  resolvePluginRelativeLinks,
  stableStringify,
} from './escaping.mjs';

export const TARGET_39 = 'kong-3.9';
export const TARGET_314 = 'kong-gateway-3.14';
export const LABEL_39 = 'Kong 3.9';
export const LABEL_314 = 'Kong Gateway 3.14';

/**
 * @typedef {string | number | boolean} ScalarLiteral
 */

/**
 * @typedef {Object} SchemaFieldDef
 * @property {string} [type]
 * @property {string} [description]
 * @property {unknown} [default]
 * @property {boolean} [required]
 * @property {boolean} [auto]
 * @property {boolean} [abstract]
 * @property {boolean} [unique]
 * @property {unknown} [eq]
 * @property {ScalarLiteral[]} [one_of]
 * @property {ScalarLiteral[]} [not_one_of]
 * @property {string} [reference]
 * @property {SchemaFieldDef} [elements]
 * @property {SchemaFieldDef} [keys]
 * @property {SchemaFieldDef} [values]
 * @property {Array<Record<string, SchemaFieldDef>>} [fields]
 * @property {Array<Record<string, SchemaFieldDef>>} [shorthand_fields]
 * @property {Array<Record<string, unknown>>} [entity_checks]
 * @property {{ message?: string } | boolean} [deprecation]
 */

/**
 * @typedef {Object} MergedField
 * @property {string} name
 * @property {SchemaFieldDef | undefined} def39
 * @property {SchemaFieldDef | undefined} def314
 */

/**
 * @typedef {Object} EntityContext
 * @property {Map<string, SchemaFieldDef>} schemas39
 * @property {Map<string, SchemaFieldDef>} schemas314
 * @property {Set<string>} uniqueNameEntities
 */

/**
 * @typedef {Object} PluginRecord
 * @property {string} name
 * @property {string} category
 * @property {string} categorySlug
 * @property {string} title
 * @property {string[]} targets
 * @property {string[]} scopes
 * @property {string[]} protocols
 * @property {Record<string, string[]>} protocolsByTarget
 * @property {boolean} requiresConfig
 * @property {SchemaFieldDef | undefined} config39
 * @property {SchemaFieldDef | undefined} config314
 * @property {import('./constraints.mjs').RenderedConstraint[]} constraints
 */

/**
 * @typedef {Object} ExtraInputField
 * @property {string} name
 * @property {string} type
 * @property {boolean} optional
 * @property {boolean} nullable
 * @property {string[]} jsdocLines
 */

/**
 * @typedef {Object} EntityInputOverride
 * @property {Set<string>} [makeOptional]
 * @property {ExtraInputField[]} [extraFields]
 */

/**
 * Input fields accepted by Kong's Admin API that are not listed in GET /schemas/<entity>.
 * Verified against both Kong 3.9 and Kong Gateway 3.14.
 * @type {Record<string, EntityInputOverride>}
 */
export const ENTITY_INPUT_OVERRIDES = {
  services: {
    makeOptional: new Set(['host']),
    extraFields: [
      {
        name: 'url',
        type: 'string',
        optional: true,
        nullable: false,
        jsdocLines: [
          'Shorthand URL to set protocol, host, port, and path together (for example `https://example.com:8443/api`).',
        ],
      },
    ],
  },
};

/**
 * Converts a Kong schema `fields` array into an insertion-ordered map keyed by field name.
 * @param {readonly Record<string, SchemaFieldDef>[] | undefined} fieldsList
 * @returns {Map<string, SchemaFieldDef>}
 */
export function fieldsArrayToMap(fieldsList) {
  /** @type {Map<string, SchemaFieldDef>} */
  const map = new Map();
  for (const entry of fieldsList ?? []) {
    if (!isPlainObject(entry)) {
      continue;
    }
    for (const [name, def] of Object.entries(entry)) {
      map.set(name, def);
    }
  }
  return map;
}

/**
 * Merges field definition lists from Kong 3.9 and Kong Gateway 3.14, keeping 3.9 field order first.
 * @param {readonly Record<string, SchemaFieldDef>[] | undefined} list39
 * @param {readonly Record<string, SchemaFieldDef>[] | undefined} list314
 * @returns {MergedField[]}
 */
export function mergeFieldMaps(list39, list314) {
  const map39 = fieldsArrayToMap(list39);
  const map314 = fieldsArrayToMap(list314);
  /** @type {MergedField[]} */
  const merged = [];
  for (const [name, def39] of map39.entries()) {
    merged.push({ name, def39, def314: map314.get(name) });
  }
  for (const [name, def314] of map314.entries()) {
    if (!map39.has(name)) {
      merged.push({ name, def39: undefined, def314 });
    }
  }
  return merged;
}

/**
 * Returns true if the field definition declares a non-null, non-undefined default value.
 * @param {SchemaFieldDef | undefined} def
 * @returns {boolean}
 */
export function hasNonNullDefault(def) {
  return def !== undefined && 'default' in def && def.default !== undefined && def.default !== null;
}

/**
 * Merges `one_of` enum value lists across both targets and identifies target-exclusive values.
 * @param {readonly ScalarLiteral[] | undefined} oneOf39
 * @param {readonly ScalarLiteral[] | undefined} oneOf314
 * @returns {{ values: ScalarLiteral[]; only39: ScalarLiteral[]; only314: ScalarLiteral[] } | null}
 */
export function mergeOneOf(oneOf39, oneOf314) {
  const a = Array.isArray(oneOf39) ? oneOf39 : undefined;
  const b = Array.isArray(oneOf314) ? oneOf314 : undefined;
  if (!a && !b) {
    return null;
  }
  if (a && !b) {
    return { values: [...a], only39: [], only314: [] };
  }
  if (!a && b) {
    return { values: [...b], only39: [], only314: [] };
  }
  const setA = new Set(a);
  const setB = new Set(b);
  const aList = a ?? [];
  const bList = b ?? [];
  const values = [...aList, ...bList.filter((v) => !setA.has(v))];
  const only39 = aList.filter((v) => !setB.has(v));
  const only314 = bList.filter((v) => !setA.has(v));
  return { values, only39, only314 };
}

/**
 * Returns true when `required === true` on every target where the field exists.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @returns {boolean}
 */
export function isRequiredEverywhere(def39, def314) {
  if (def39 && def314) {
    return def39.required === true && def314.required === true;
  }
  const sole = def39 ?? def314;
  return sole?.required === true;
}

/**
 * Returns true when `auto === true` on every target where the field exists.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @returns {boolean}
 */
export function isAutoEverywhere(def39, def314) {
  if (def39 && def314) {
    return def39.auto === true && def314.auto === true;
  }
  const sole = def39 ?? def314;
  return sole?.auto === true;
}

/**
 * Returns true if the schema node is missing, abstract, or has no concrete subfields.
 * @param {SchemaFieldDef | undefined} def
 * @returns {boolean}
 */
export function isAbstractOrEmptyRecord(def) {
  if (!def) {
    return true;
  }
  return def.abstract === true || !Array.isArray(def.fields) || def.fields.length === 0;
}

/**
 * Determines whether a field is required in an accepted (input/config) payload.
 *
 * A field is required only when:
 * - it exists in both targets (or in the sole target if inside a single-target record)
 * - `required` is true wherever it exists
 * - it has no non-null `default` in either target
 * - it is not `auto` in either target
 * - if it is a concrete `record`, at least one of its subfields is itself required
 *   (Kong auto-populates records whose subfields all have defaults or are optional).
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {boolean} [insideSingleTarget=false]
 * @returns {boolean}
 */
export function isRequiredInInput(def39, def314, insideSingleTarget = false) {
  const presentInBoth = def39 !== undefined && def314 !== undefined;
  if (!insideSingleTarget && !presentInBoth) {
    return false;
  }
  if (!isRequiredEverywhere(def39, def314)) {
    return false;
  }
  if (hasNonNullDefault(def39) || hasNonNullDefault(def314)) {
    return false;
  }
  if (def39?.auto === true || def314?.auto === true) {
    return false;
  }

  const type39 = def39?.type;
  const type314 = def314?.type;
  const isRecord =
    (type39 === undefined || type39 === 'record') &&
    (type314 === undefined || type314 === 'record');
  if (isRecord) {
    if (isAbstractOrEmptyRecord(def39) && isAbstractOrEmptyRecord(def314)) {
      return false;
    }
    const subFields = mergeFieldMaps(def39?.fields, def314?.fields);
    return subFields.some((sub) =>
      isRequiredInInput(sub.def39, sub.def314, insideSingleTarget || !presentInBoth),
    );
  }
  return true;
}

/**
 * Collects target-exclusive `one_of` notes from a field and its nested `elements` schema.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {string[]} notes
 * @returns {void}
 */
export function collectNestedOneOfNotes(def39, def314, notes) {
  const merged = mergeOneOf(def39?.one_of, def314?.one_of);
  if (merged) {
    if (merged.only39.length > 0) {
      notes.push(
        `${LABEL_39} only values: ${merged.only39.map((v) => `\`${formatLiteral(v)}\``).join(', ')}.`,
      );
    }
    if (merged.only314.length > 0) {
      notes.push(
        `${LABEL_314} only values: ${merged.only314.map((v) => `\`${formatLiteral(v)}\``).join(', ')}.`,
      );
    }
  }
  if (def39?.elements || def314?.elements) {
    collectNestedOneOfNotes(def39?.elements, def314?.elements, notes);
  }
}

/**
 * Builds JSDoc comment lines for a generated TypeScript member from its per-target definitions.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {{ isShorthand?: boolean; suppressTargetNote?: boolean; pluginName?: string | undefined }} [options]
 * @returns {string[]}
 */
export function buildFieldJsDocLines(def39, def314, options = {}) {
  const { isShorthand = false, suppressTargetNote = false, pluginName = undefined } = options;
  /** @type {string[]} */
  const lines = [];

  if (def39?.description) {
    lines.push(resolvePluginRelativeLinks(def39.description, pluginName));
  }

  if (!suppressTargetNote) {
    if (def39 && !def314) {
      lines.push(`${LABEL_39} only.`);
    } else if (!def39 && def314) {
      lines.push(`${LABEL_314} only.`);
    }
  }

  if (def39 && def314 && def39.type && def314.type && def39.type !== def314.type) {
    lines.push(
      `Type differs between targets: ${LABEL_39} uses \`${def39.type}\`; ${LABEL_314} uses \`${def314.type}\`.`,
    );
  }

  collectNestedOneOfNotes(def39, def314, lines);

  const hasDef39 = hasNonNullDefault(def39);
  const hasDef314 = hasNonNullDefault(def314);
  if (def39 && def314) {
    if (hasDef39 && hasDef314) {
      const s39 = stableStringify(def39.default);
      const s314 = stableStringify(def314.default);
      if (s39 === s314) {
        lines.push(`@default ${formatDefaultValue(def39.default)}`);
      } else {
        lines.push(
          `@default ${LABEL_39}: ${formatDefaultValue(def39.default)}; ${LABEL_314}: ${formatDefaultValue(def314.default)}`,
        );
      }
    } else if (hasDef39) {
      lines.push(`@default ${LABEL_39}: ${formatDefaultValue(def39.default)}; ${LABEL_314}: none`);
    } else if (hasDef314) {
      lines.push(`@default ${LABEL_39}: none; ${LABEL_314}: ${formatDefaultValue(def314.default)}`);
    }
  } else if (hasDef39) {
    lines.push(`@default ${formatDefaultValue(def39?.default)}`);
  } else if (hasDef314) {
    lines.push(`@default ${formatDefaultValue(def314?.default)}`);
  }

  if (def39?.deprecation) {
    const dep = def39.deprecation;
    if (isPlainObject(dep) && typeof dep.message === 'string' && dep.message.trim()) {
      lines.push(`@deprecated ${resolvePluginRelativeLinks(dep.message.trim(), pluginName)}`);
    } else {
      lines.push('@deprecated');
    }
  } else if (isShorthand && def39?.description?.toLowerCase().includes('deprecated')) {
    lines.push('@deprecated');
  }

  return lines;
}

/**
 * Renders the TypeScript accepted input shape for a Kong `foreign` reference field.
 * @param {string | undefined} reference
 * @param {EntityContext} entityContext
 * @returns {string}
 */
export function renderForeignAcceptedType(reference, entityContext) {
  const variants = ['{ id: string }'];
  if (reference === 'consumers') {
    variants.push('{ username: string }');
  } else if (reference && entityContext.uniqueNameEntities.has(reference)) {
    variants.push('{ name: string }');
  }
  return variants.join(' | ');
}

/**
 * Renders a TypeScript type when both targets share the same Kong type (or only one exists).
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {'accepted' | 'returned'} mode
 * @param {boolean} insideSingleTarget
 * @param {EntityContext} entityContext
 * @param {string | undefined} pluginName
 * @returns {string}
 */
export function renderSingleType(
  def39,
  def314,
  mode,
  insideSingleTarget,
  entityContext,
  pluginName,
) {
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
      const elemType = renderType(
        elem39,
        elem314,
        mode,
        insideSingleTarget,
        entityContext,
        pluginName,
      );
      return `Array<${elemType}>`;
    }
    case 'map': {
      const val39 = def39?.values;
      const val314 = def314?.values;
      if (!val39 && !val314) {
        return 'Record<string, unknown>';
      }
      const valType = renderType(
        val39,
        val314,
        mode,
        insideSingleTarget,
        entityContext,
        pluginName,
      );
      return `Record<string, ${valType}>`;
    }
    case 'foreign': {
      if (mode === 'returned') {
        return '{ id: string }';
      }
      const ref = def39?.reference ?? def314?.reference;
      return renderForeignAcceptedType(ref, entityContext);
    }
    case 'json':
      return 'unknown';
    case 'record': {
      if (isAbstractOrEmptyRecord(def39) && isAbstractOrEmptyRecord(def314)) {
        return 'Record<string, unknown>';
      }
      const body = renderRecordMembers(def39, def314, mode, insideSingleTarget, entityContext, {
        pluginName,
      });
      return `{\n${body}}`;
    }
    default:
      return 'unknown';
  }
}

/**
 * Renders the TypeScript type expression for a Kong schema field across both targets.
 * @param {SchemaFieldDef | undefined} def39
 * @param {SchemaFieldDef | undefined} def314
 * @param {'accepted' | 'returned'} mode
 * @param {boolean} insideSingleTarget
 * @param {EntityContext} entityContext
 * @param {string | undefined} [pluginName]
 * @returns {string}
 */
export function renderType(def39, def314, mode, insideSingleTarget, entityContext, pluginName) {
  const type39 = def39?.type;
  const type314 = def314?.type;
  if (type39 && type314 && type39 !== type314) {
    const t39 = renderSingleType(def39, undefined, mode, true, entityContext, pluginName);
    const t314 = renderSingleType(undefined, def314, mode, true, entityContext, pluginName);
    return t39 === t314 ? t39 : `${t39} | ${t314}`;
  }
  return renderSingleType(def39, def314, mode, insideSingleTarget, entityContext, pluginName);
}

/**
 * Appends `| null` to a TypeScript type expression unless it is `unknown` or already nullable.
 * @param {string} tsType
 * @returns {string}
 */
export function withNullable(tsType) {
  if (tsType === 'unknown' || tsType.endsWith('| null')) {
    return tsType;
  }
  return `${tsType} | null`;
}

/**
 * Renders all TypeScript property declarations inside a `record` schema node.
 * @param {SchemaFieldDef | undefined} rec39
 * @param {SchemaFieldDef | undefined} rec314
 * @param {'accepted' | 'returned'} mode
 * @param {boolean} insideSingleTarget
 * @param {EntityContext} entityContext
 * @param {{ entityName?: string; isTopLevelEntity?: boolean; pluginName?: string | undefined }} [options]
 * @returns {string}
 */
export function renderRecordMembers(
  rec39,
  rec314,
  mode,
  insideSingleTarget,
  entityContext,
  options = {},
) {
  const { entityName = undefined, isTopLevelEntity = false, pluginName = undefined } = options;
  const overrides =
    isTopLevelEntity && mode === 'accepted' && entityName
      ? ENTITY_INPUT_OVERRIDES[entityName]
      : undefined;
  const parentSingleTarget = insideSingleTarget || rec39 === undefined || rec314 === undefined;

  /** @type {string[]} */
  const lines = [];
  const regularFields = mergeFieldMaps(rec39?.fields, rec314?.fields);
  const regularNames = new Set(regularFields.map((f) => f.name));

  for (const { name, def39, def314 } of regularFields) {
    if (
      isTopLevelEntity &&
      mode === 'accepted' &&
      (name === 'created_at' || name === 'updated_at')
    ) {
      continue;
    }

    const fieldSingleTarget = parentSingleTarget || def39 === undefined || def314 === undefined;
    const jsdocLines = buildFieldJsDocLines(def39, def314, {
      suppressTargetNote: parentSingleTarget,
      pluginName,
    });
    const jsdoc = formatJsDoc(jsdocLines);

    // Special generic handling for the `plugins` entity's `name` and `config` fields.
    if (isTopLevelEntity && entityName === 'plugins' && name === 'name') {
      lines.push(`${jsdoc}${formatPropName(name)}: N;`);
      continue;
    }
    if (isTopLevelEntity && entityName === 'plugins' && name === 'config') {
      if (mode === 'returned') {
        lines.push(`${jsdoc}${formatPropName(name)}: ReturnedConfigOf<N>;`);
      }
      continue;
    }

    const tsType = renderType(def39, def314, mode, fieldSingleTarget, entityContext, pluginName);

    if (mode === 'returned') {
      const onlyInOneTarget = !parentSingleTarget && (def39 === undefined || def314 === undefined);
      const nonNull = isRequiredEverywhere(def39, def314) || isAutoEverywhere(def39, def314);
      const finalType = nonNull ? tsType : withNullable(tsType);
      const opt = onlyInOneTarget ? '?' : '';
      lines.push(`${jsdoc}${formatPropName(name)}${opt}: ${finalType};`);
    } else {
      const forcedOptional =
        (isTopLevelEntity && name === 'id') || Boolean(overrides?.makeOptional?.has(name));
      const required = !forcedOptional && isRequiredInInput(def39, def314, parentSingleTarget);
      if (required) {
        lines.push(`${jsdoc}${formatPropName(name)}: ${tsType};`);
      } else {
        lines.push(`${jsdoc}${formatPropName(name)}?: ${withNullable(tsType)};`);
      }
    }
  }

  if (overrides?.extraFields) {
    for (const extra of overrides.extraFields) {
      const jsdoc = formatJsDoc(extra.jsdocLines);
      const opt = extra.optional ? '?' : '';
      const finalType = extra.nullable ? withNullable(extra.type) : extra.type;
      lines.push(`${jsdoc}${formatPropName(extra.name)}${opt}: ${finalType};`);
    }
  }

  const shorthandFields = mergeFieldMaps(rec39?.shorthand_fields, rec314?.shorthand_fields);
  for (const { name, def39, def314 } of shorthandFields) {
    if (regularNames.has(name)) {
      continue;
    }
    const fieldSingleTarget = parentSingleTarget || def39 === undefined || def314 === undefined;
    const jsdocLines = buildFieldJsDocLines(def39, def314, {
      isShorthand: true,
      suppressTargetNote: parentSingleTarget,
      pluginName,
    });
    const jsdoc = formatJsDoc(jsdocLines);
    const tsType = renderType(def39, def314, mode, fieldSingleTarget, entityContext, pluginName);
    lines.push(`${jsdoc}${formatPropName(name)}?: ${withNullable(tsType)};`);
  }

  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
}

/**
 * Extracts supported attachment scopes for a plugin from its top-level foreign fields.
 * @param {SchemaFieldDef | undefined} schema39
 * @param {SchemaFieldDef | undefined} schema314
 * @returns {string[]}
 */
export function extractPluginScopes(schema39, schema314) {
  const fields39 = fieldsArrayToMap(schema39?.fields);
  const fields314 = fieldsArrayToMap(schema314?.fields);
  const scopes = ['global', 'service', 'route', 'consumer'];
  for (const scope of ['service', 'route', 'consumer']) {
    const f39 = fields39.get(scope);
    const f314 = fields314.get(scope);
    const pinnedNull39 = f39 !== undefined && 'eq' in f39 && f39.eq === null;
    const pinnedNull314 = f314 !== undefined && 'eq' in f314 && f314.eq === null;
    if (pinnedNull39 || pinnedNull314) {
      const idx = scopes.indexOf(scope);
      if (idx !== -1) {
        scopes.splice(idx, 1);
      }
    }
  }
  return scopes;
}

/**
 * Extracts common protocols (accepted across every recorded target of the plugin)
 * along with the exact list accepted on each target.
 * @param {SchemaFieldDef | undefined} schema39
 * @param {SchemaFieldDef | undefined} schema314
 * @returns {{ protocols: string[]; protocolsByTarget: Record<string, string[]> }}
 */
export function extractPluginProtocolDetails(schema39, schema314) {
  /** @type {Record<string, string[]>} */
  const protocolsByTarget = {};
  const p39 = schema39
    ? (fieldsArrayToMap(schema39.fields).get('protocols')?.elements?.one_of ?? []).map(String)
    : undefined;
  const p314 = schema314
    ? (fieldsArrayToMap(schema314.fields).get('protocols')?.elements?.one_of ?? []).map(String)
    : undefined;
  if (p39) {
    protocolsByTarget[TARGET_39] = [...p39];
  }
  if (p314) {
    protocolsByTarget[TARGET_314] = [...p314];
  }

  /** @type {string[]} */
  let protocols;
  if (p39 && p314) {
    const set314 = new Set(p314);
    protocols = p39.filter((protocol) => set314.has(protocol));
  } else {
    protocols = [...(p39 ?? p314 ?? [])];
  }

  return { protocols, protocolsByTarget };
}

/**
 * Extracts the common protocols supported by a plugin across its recorded targets.
 * @param {SchemaFieldDef | undefined} schema39
 * @param {SchemaFieldDef | undefined} schema314
 * @returns {string[]}
 */
export function extractPluginProtocols(schema39, schema314) {
  return extractPluginProtocolDetails(schema39, schema314).protocols;
}

/**
 * Finds foreign-key field names on `childEntity` referencing `parentEntity`.
 * @param {string} childEntity
 * @param {string} parentEntity
 * @param {EntityContext} entityContext
 * @returns {string[]}
 */
export function findForeignFieldsReferencing(childEntity, parentEntity, entityContext) {
  const s39 = entityContext.schemas39.get(childEntity);
  const s314 = entityContext.schemas314.get(childEntity);
  const merged = mergeFieldMaps(s39?.fields, s314?.fields);
  /** @type {string[]} */
  const matches = [];
  for (const { name, def39, def314 } of merged) {
    const def = def39 ?? def314;
    if (def?.type === 'foreign' && def.reference === parentEntity) {
      matches.push(name);
    }
  }
  return matches;
}

/**
 * Collects dot/bracket paths of all schema nodes whose `type` equals `targetType`.
 * @param {SchemaFieldDef | undefined} node
 * @param {string} targetType
 * @param {string} currentPath
 * @param {Set<string>} paths
 * @returns {void}
 */
export function collectSchemaPathsByType(node, targetType, currentPath, paths) {
  if (!isPlainObject(node)) {
    return;
  }
  if (node.type === targetType && currentPath) {
    paths.add(currentPath);
  }
  if (Array.isArray(node.fields)) {
    for (const entry of node.fields) {
      if (!isPlainObject(entry)) {
        continue;
      }
      for (const [fieldName, fieldDef] of Object.entries(entry)) {
        const nextPath = currentPath ? `${currentPath}.${fieldName}` : fieldName;
        collectSchemaPathsByType(fieldDef, targetType, nextPath, paths);
      }
    }
  }
  if ((node.type === 'array' || node.type === 'set') && isPlainObject(node.elements)) {
    const nextPath = currentPath ? `${currentPath}[]` : '[]';
    collectSchemaPathsByType(node.elements, targetType, nextPath, paths);
  }
  if (node.type === 'map' && isPlainObject(node.values)) {
    const nextPath = currentPath ? `${currentPath}.*` : '*';
    collectSchemaPathsByType(node.values, targetType, nextPath, paths);
  }
}

export { escapeJsDoc };
