// @ts-check

import { formatJsDoc, formatLiteral, isPlainObject } from './escaping.mjs';
import { fieldsArrayToMap } from './schema.mjs';

/**
 * @typedef {import('./schema.mjs').SchemaFieldDef} SchemaFieldDef
 */

/**
 * @typedef {Object} RenderedConstraint
 * @property {'sentence' | 'code'} kind
 * @property {string} checkType
 * @property {string} sentence
 * @property {Record<string, unknown>} raw
 */

/**
 * Formats an inline code span safely for Markdown / JSDoc prose.
 * @param {string} text
 * @returns {string}
 */
function inlineCode(text) {
  const runs = text.match(/`+/g);
  const maxTicks = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  if (maxTicks === 0) {
    return `\`${text}\``;
  }
  const fence = '`'.repeat(maxTicks + 1);
  return `${fence} ${text} ${fence}`;
}

/**
 * Joins an array of items in English (`a`, `a and b`, `a, b, and c`).
 * @param {readonly string[]} items
 * @param {'and' | 'or'} conjunction
 * @returns {string}
 */
function joinEnglishList(items, conjunction) {
  if (items.length === 0) {
    return '';
  }
  if (items.length === 1) {
    return items[0] ?? '';
  }
  if (items.length === 2) {
    return `${items[0]} ${conjunction} ${items[1]}`;
  }
  return `${items.slice(0, -1).join(', ')}, ${conjunction} ${items[items.length - 1]}`;
}

/**
 * Formats a list of field names as inline code spans joined in English.
 * @param {readonly string[]} fields
 * @param {'and' | 'or'} conjunction
 * @returns {string}
 */
function formatFieldList(fields, conjunction) {
  return joinEnglishList(
    fields.map((field) => inlineCode(field)),
    conjunction,
  );
}

/**
 * Formats a scalar or JSON value as an inline code literal.
 * @param {unknown} value
 * @returns {string}
 */
function formatValueCode(value) {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return inlineCode(formatLiteral(value));
  }
  return inlineCode(JSON.stringify(value) ?? 'undefined');
}

/**
 * Qualifies a field name relative to the target root (`config` for plugins, entity root for entities).
 * @param {string} fieldName
 * @param {string} prefix
 * @param {boolean} stripRootConfigPrefix
 * @returns {string}
 */
function qualifyFieldName(fieldName, prefix, stripRootConfigPrefix) {
  if (stripRootConfigPrefix && prefix === '') {
    return fieldName.startsWith('config.') ? fieldName.slice('config.'.length) : fieldName;
  }
  return prefix ? `${prefix}.${fieldName}` : fieldName;
}

/**
 * Checks whether an object contains only keys from `allowedKeys`.
 * @param {Record<string, unknown>} obj
 * @param {readonly string[]} allowedKeys
 * @returns {boolean}
 */
function hasOnlyKeys(obj, allowedKeys) {
  const allowed = new Set(allowedKeys);
  return Object.keys(obj).every((key) => allowed.has(key));
}

/**
 * Formats a Kong `if_match` schema predicate into a clause, or returns `null` if unknown.
 * @param {unknown} predicate
 * @returns {string | null}
 */
function formatIfMatchPredicate(predicate) {
  if (!isPlainObject(predicate)) {
    return null;
  }
  const keys = Object.keys(predicate);
  if (keys.length !== 1) {
    return null;
  }

  if ('eq' in predicate) {
    return `equals ${formatValueCode(predicate.eq)}`;
  }
  if ('one_of' in predicate && Array.isArray(predicate.one_of) && predicate.one_of.length > 0) {
    if (predicate.one_of.length === 1) {
      return `equals ${formatValueCode(predicate.one_of[0])}`;
    }
    return `is one of ${joinEnglishList(predicate.one_of.map(formatValueCode), 'or')}`;
  }
  if (
    'not_one_of' in predicate &&
    Array.isArray(predicate.not_one_of) &&
    predicate.not_one_of.length > 0
  ) {
    if (predicate.not_one_of.length === 1) {
      return `is not ${formatValueCode(predicate.not_one_of[0])}`;
    }
    return `is not one of ${joinEnglishList(predicate.not_one_of.map(formatValueCode), 'or')}`;
  }
  if ('gt' in predicate && typeof predicate.gt === 'number') {
    return `is greater than ${formatValueCode(predicate.gt)}`;
  }
  if ('match' in predicate && typeof predicate.match === 'string') {
    return `matches ${formatValueCode(predicate.match)}`;
  }
  if (
    'match_any' in predicate &&
    isPlainObject(predicate.match_any) &&
    hasOnlyKeys(predicate.match_any, ['patterns']) &&
    Array.isArray(predicate.match_any.patterns) &&
    predicate.match_any.patterns.length > 0 &&
    predicate.match_any.patterns.every((p) => typeof p === 'string')
  ) {
    return `matches any of ${joinEnglishList(predicate.match_any.patterns.map(formatValueCode), 'or')}`;
  }
  if (
    'elements' in predicate &&
    isPlainObject(predicate.elements) &&
    hasOnlyKeys(predicate.elements, ['not_one_of', 'type']) &&
    Array.isArray(predicate.elements.not_one_of) &&
    predicate.elements.not_one_of.length > 0
  ) {
    return `contains none of ${joinEnglishList(predicate.elements.not_one_of.map(formatValueCode), 'or')}`;
  }

  return null;
}

/**
 * Formats a Kong `then_match` schema predicate into a clause, or returns `null` if unknown.
 * @param {unknown} predicate
 * @returns {string | null}
 */
function formatThenMatchPredicate(predicate) {
  if (!isPlainObject(predicate)) {
    return null;
  }
  const keys = Object.keys(predicate);
  if (keys.length !== 1) {
    return null;
  }

  if (predicate.required === true) {
    return 'is required';
  }
  if ('eq' in predicate) {
    return `must equal ${formatValueCode(predicate.eq)}`;
  }
  if ('one_of' in predicate && Array.isArray(predicate.one_of) && predicate.one_of.length > 0) {
    if (predicate.one_of.length === 1) {
      return `must equal ${formatValueCode(predicate.one_of[0])}`;
    }
    return `must be one of ${joinEnglishList(predicate.one_of.map(formatValueCode), 'or')}`;
  }
  if (
    'not_one_of' in predicate &&
    Array.isArray(predicate.not_one_of) &&
    predicate.not_one_of.length > 0
  ) {
    if (predicate.not_one_of.length === 1) {
      return `must not equal ${formatValueCode(predicate.not_one_of[0])}`;
    }
    return `must not be one of ${joinEnglishList(predicate.not_one_of.map(formatValueCode), 'or')}`;
  }
  if ('contains' in predicate) {
    return `must contain ${formatValueCode(predicate.contains)}`;
  }
  if ('len_eq' in predicate && typeof predicate.len_eq === 'number') {
    return predicate.len_eq === 0
      ? 'must be empty'
      : `must have length ${formatValueCode(predicate.len_eq)}`;
  }

  return null;
}

/**
 * Qualifies field names inside a check object so raw fallback blocks reflect table paths.
 * @param {Record<string, unknown>} check
 * @param {string} prefix
 * @param {boolean} stripRootConfigPrefix
 * @returns {Record<string, unknown>}
 */
function qualifyCheckObject(check, prefix, stripRootConfigPrefix) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [key, value] of Object.entries(check)) {
    if (
      (key === 'at_least_one_of' ||
        key === 'only_one_of' ||
        key === 'mutually_exclusive' ||
        key === 'mutually_required' ||
        key === 'distinct') &&
      Array.isArray(value)
    ) {
      out[key] = value.map((v) => qualifyFieldName(String(v), prefix, stripRootConfigPrefix));
    } else if (key === 'custom_entity_check' && isPlainObject(value)) {
      /** @type {Record<string, unknown>} */
      const next = { ...value };
      if (Array.isArray(value.field_sources)) {
        next.field_sources = value.field_sources.map((v) =>
          qualifyFieldName(String(v), prefix, stripRootConfigPrefix),
        );
      }
      out[key] = next;
    } else if (key === 'conditional' && isPlainObject(value)) {
      /** @type {Record<string, unknown>} */
      const next = { ...value };
      if (typeof value.if_field === 'string') {
        next.if_field = qualifyFieldName(value.if_field, prefix, stripRootConfigPrefix);
      }
      if (typeof value.then_field === 'string') {
        next.then_field = qualifyFieldName(value.then_field, prefix, stripRootConfigPrefix);
      }
      out[key] = next;
    } else if (key === 'conditional_at_least_one_of' && isPlainObject(value)) {
      /** @type {Record<string, unknown>} */
      const next = { ...value };
      if (typeof value.if_field === 'string') {
        next.if_field = qualifyFieldName(value.if_field, prefix, stripRootConfigPrefix);
      }
      if (Array.isArray(value.then_at_least_one_of)) {
        next.then_at_least_one_of = value.then_at_least_one_of.map((v) =>
          qualifyFieldName(String(v), prefix, stripRootConfigPrefix),
        );
      }
      out[key] = next;
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Formats one Kong `entity_checks` entry into a plain-English sentence or code fallback.
 * @param {Record<string, unknown>} check
 * @param {string} prefix
 * @param {boolean} stripRootConfigPrefix
 * @returns {RenderedConstraint}
 */
export function formatEntityCheck(check, prefix, stripRootConfigPrefix) {
  const qualified = qualifyCheckObject(check, prefix, stripRootConfigPrefix);
  const checkKeys = Object.keys(qualified);
  const checkType = checkKeys[0] ?? 'unknown';

  const makeFallback = () => ({
    kind: /** @type {const} */ ('code'),
    checkType,
    sentence: 'Additional constraint enforced by Kong (see schema check below).',
    raw: qualified,
  });

  if (checkKeys.length !== 1) {
    return makeFallback();
  }

  if (
    'at_least_one_of' in qualified &&
    Array.isArray(qualified.at_least_one_of) &&
    qualified.at_least_one_of.length > 0 &&
    qualified.at_least_one_of.every((v) => typeof v === 'string')
  ) {
    const [first] = qualified.at_least_one_of;
    const sentence =
      qualified.at_least_one_of.length === 1 && first !== undefined
        ? `${inlineCode(first)} must be set.`
        : `At least one of ${formatFieldList(qualified.at_least_one_of, 'or')} must be set.`;
    return {
      kind: 'sentence',
      checkType,
      sentence,
      raw: qualified,
    };
  }

  if (
    'only_one_of' in qualified &&
    Array.isArray(qualified.only_one_of) &&
    qualified.only_one_of.length > 0 &&
    qualified.only_one_of.every((v) => typeof v === 'string')
  ) {
    return {
      kind: 'sentence',
      checkType,
      sentence: `Only one of ${formatFieldList(qualified.only_one_of, 'or')} may be set.`,
      raw: qualified,
    };
  }

  if (
    'mutually_exclusive' in qualified &&
    Array.isArray(qualified.mutually_exclusive) &&
    qualified.mutually_exclusive.length > 0 &&
    qualified.mutually_exclusive.every((v) => typeof v === 'string')
  ) {
    return {
      kind: 'sentence',
      checkType,
      sentence: `${formatFieldList(qualified.mutually_exclusive, 'and')} cannot be set together.`,
      raw: qualified,
    };
  }

  if (
    'mutually_required' in qualified &&
    Array.isArray(qualified.mutually_required) &&
    qualified.mutually_required.length > 0 &&
    qualified.mutually_required.every((v) => typeof v === 'string')
  ) {
    const verb =
      qualified.mutually_required.length > 2 ? 'must all be set together' : 'must be set together';
    return {
      kind: 'sentence',
      checkType,
      sentence: `${formatFieldList(qualified.mutually_required, 'and')} ${verb} when any of them is set.`,
      raw: qualified,
    };
  }

  if (
    'distinct' in qualified &&
    Array.isArray(qualified.distinct) &&
    qualified.distinct.length > 0 &&
    qualified.distinct.every((v) => typeof v === 'string')
  ) {
    return {
      kind: 'sentence',
      checkType,
      sentence: `${formatFieldList(qualified.distinct, 'and')} must have distinct values.`,
      raw: qualified,
    };
  }

  if (
    'custom_entity_check' in qualified &&
    isPlainObject(qualified.custom_entity_check) &&
    hasOnlyKeys(qualified.custom_entity_check, ['field_sources', 'run_with_missing_fields'])
  ) {
    const sources = qualified.custom_entity_check.field_sources;
    if (
      Array.isArray(sources) &&
      sources.length > 0 &&
      sources.every((v) => typeof v === 'string')
    ) {
      return {
        kind: 'sentence',
        checkType,
        sentence: `Kong runs an additional validation on ${formatFieldList(sources, 'and')}.`,
        raw: qualified,
      };
    }
    return {
      kind: 'sentence',
      checkType,
      sentence: 'Kong runs an additional validation on this schema.',
      raw: qualified,
    };
  }

  if (
    'conditional' in qualified &&
    isPlainObject(qualified.conditional) &&
    hasOnlyKeys(qualified.conditional, [
      'if_field',
      'if_match',
      'then_field',
      'then_match',
      'then_err',
    ]) &&
    typeof qualified.conditional.if_field === 'string' &&
    typeof qualified.conditional.then_field === 'string'
  ) {
    const ifClause = formatIfMatchPredicate(qualified.conditional.if_match);
    const thenClause = formatThenMatchPredicate(qualified.conditional.then_match);
    if (ifClause && thenClause) {
      return {
        kind: 'sentence',
        checkType,
        sentence: `When ${inlineCode(qualified.conditional.if_field)} ${ifClause}, ${inlineCode(qualified.conditional.then_field)} ${thenClause}.`,
        raw: qualified,
      };
    }
    return makeFallback();
  }

  if (
    'conditional_at_least_one_of' in qualified &&
    isPlainObject(qualified.conditional_at_least_one_of) &&
    hasOnlyKeys(qualified.conditional_at_least_one_of, [
      'if_field',
      'if_match',
      'then_at_least_one_of',
      'then_err',
    ]) &&
    typeof qualified.conditional_at_least_one_of.if_field === 'string' &&
    Array.isArray(qualified.conditional_at_least_one_of.then_at_least_one_of) &&
    qualified.conditional_at_least_one_of.then_at_least_one_of.length > 0 &&
    qualified.conditional_at_least_one_of.then_at_least_one_of.every((v) => typeof v === 'string')
  ) {
    const ifClause = formatIfMatchPredicate(qualified.conditional_at_least_one_of.if_match);
    if (ifClause) {
      const thenFields = qualified.conditional_at_least_one_of.then_at_least_one_of;
      const [firstThen] = thenFields;
      const thenClause =
        thenFields.length === 1 && firstThen !== undefined
          ? `${inlineCode(firstThen)} must be set`
          : `at least one of ${formatFieldList(thenFields, 'or')} must be set`;
      return {
        kind: 'sentence',
        checkType,
        sentence: `When ${inlineCode(qualified.conditional_at_least_one_of.if_field)} ${ifClause}, ${thenClause}.`,
        raw: qualified,
      };
    }
    return makeFallback();
  }

  return makeFallback();
}

/**
 * Recursively collects `entity_checks` from a schema subtree, tracking table field-path notation.
 * @param {SchemaFieldDef | undefined} node
 * @param {string} prefix
 * @param {boolean} stripRootConfigPrefix
 * @param {RenderedConstraint[]} out
 * @returns {void}
 */
function walkSchemaConstraints(node, prefix, stripRootConfigPrefix, out) {
  if (!isPlainObject(node)) {
    return;
  }
  if (Array.isArray(node.entity_checks)) {
    for (const check of node.entity_checks) {
      if (isPlainObject(check)) {
        out.push(formatEntityCheck(check, prefix, stripRootConfigPrefix));
      }
    }
  }

  for (const fieldMapKey of /** @type {const} */ (['fields', 'shorthand_fields'])) {
    const list = node[fieldMapKey];
    if (!Array.isArray(list)) {
      continue;
    }
    for (const [name, def] of fieldsArrayToMap(list).entries()) {
      const nextPrefix = prefix ? `${prefix}.${name}` : name;
      walkSchemaConstraints(def, nextPrefix, stripRootConfigPrefix, out);
    }
  }

  if ((node.type === 'array' || node.type === 'set') && isPlainObject(node.elements)) {
    const nextPrefix = prefix ? `${prefix}[]` : '[]';
    walkSchemaConstraints(node.elements, nextPrefix, stripRootConfigPrefix, out);
  }
  if (node.type === 'map' && isPlainObject(node.values)) {
    const nextPrefix = prefix ? `${prefix}.*` : '*';
    walkSchemaConstraints(node.values, nextPrefix, stripRootConfigPrefix, out);
  }
}

/**
 * Extracts all constraints for a Kong 3.9 plugin schema (root + nested `config` subtree).
 * @param {SchemaFieldDef | undefined} schema39
 * @returns {RenderedConstraint[]}
 */
export function extractPluginConstraints(schema39) {
  if (!schema39) {
    return [];
  }
  /** @type {RenderedConstraint[]} */
  const out = [];
  if (Array.isArray(schema39.entity_checks)) {
    for (const check of schema39.entity_checks) {
      if (isPlainObject(check)) {
        out.push(formatEntityCheck(check, '', true));
      }
    }
  }
  const configNode = fieldsArrayToMap(schema39.fields).get('config');
  if (configNode) {
    walkSchemaConstraints(configNode, '', false, out);
  }
  return out;
}

/**
 * Extracts all constraints for a Kong 3.9 entity schema (root + nested fields/elements/values).
 * @param {SchemaFieldDef | undefined} schema39
 * @returns {RenderedConstraint[]}
 */
export function extractEntityConstraints(schema39) {
  if (!schema39) {
    return [];
  }
  /** @type {RenderedConstraint[]} */
  const out = [];
  walkSchemaConstraints(schema39, '', false, out);
  return out;
}

/**
 * Renders the Markdown `## Constraints` section for a plugin page, or `''` if there are none.
 * @param {readonly RenderedConstraint[]} constraints
 * @returns {string}
 */
export function renderConstraintsMarkdownSection(constraints) {
  if (constraints.length === 0) {
    return '';
  }

  /** @type {string[]} */
  const blocks = [];
  /** @type {string[]} */
  let currentList = [];

  const flushList = () => {
    if (currentList.length > 0) {
      blocks.push(currentList.join('\n'));
      currentList = [];
    }
  };

  for (const constraint of constraints) {
    if (constraint.kind === 'sentence') {
      currentList.push(`- ${constraint.sentence}`);
    } else {
      flushList();
      blocks.push(`\`\`\`json\n${JSON.stringify(constraint.raw, null, 2)}\n\`\`\``);
    }
  }
  flushList();

  return (
    '## Constraints\n\n' +
    'Cross-field constraints recorded from Kong 3.9:\n\n' +
    `${blocks.join('\n\n')}\n`
  );
}

/**
 * Formats JSDoc comment for a top-level plugin config interface or entity Input interface,
 * appending a `Constraints (Kong 3.9):` bullet list when constraints are present.
 * @param {string} summaryLine
 * @param {readonly RenderedConstraint[]} constraints
 * @returns {string}
 */
export function formatInterfaceJsDocWithConstraints(summaryLine, constraints) {
  if (constraints.length === 0) {
    return formatJsDoc([summaryLine]);
  }
  const bullets = constraints.map((c) => `- ${c.sentence}`).join('\n');
  return formatJsDoc([`${summaryLine}\n\nConstraints (Kong 3.9):\n${bullets}`]);
}
