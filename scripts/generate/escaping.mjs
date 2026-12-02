// @ts-check

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Returns true if `value` is a non-null plain object (not an array).
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Serializes any JSON-compatible value with object keys sorted deterministically.
 * @param {unknown} value
 * @returns {string}
 */
export function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (isPlainObject(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Escapes text for safe inclusion inside a JSDoc block comment.
 * @param {unknown} text
 * @returns {string}
 */
export function escapeJsDoc(text) {
  return String(text).replace(/\r\n?/g, '\n').replaceAll('*/', '*\\/').trim();
}

/**
 * Resolves fragment-only Kong docs links (`](#section)`) to the full plugin documentation page.
 * @param {string} text
 * @param {string | undefined} pluginName
 * @returns {string}
 */
export function resolvePluginRelativeLinks(text, pluginName) {
  if (!pluginName || typeof text !== 'string') {
    return text;
  }
  return text.replace(/\]\(#[^)]*\)/g, `](https://developer.konghq.com/plugins/${pluginName}/)`);
}

/**
 * Formats an object property name as a bare identifier when valid, or as a JSON string literal.
 * @param {string} name
 * @returns {string}
 */
export function formatPropName(name) {
  return IDENTIFIER_RE.test(name) ? name : JSON.stringify(name);
}

/**
 * Formats a primitive value as a single-line TypeScript literal.
 * @param {string | number | boolean} value
 * @returns {string}
 */
export function formatLiteral(value) {
  if (typeof value === 'string') {
    let out = "'";
    for (const ch of value) {
      switch (ch) {
        case '\\':
          out += '\\\\';
          break;
        case "'":
          out += "\\'";
          break;
        case '\n':
          out += '\\n';
          break;
        case '\r':
          out += '\\r';
          break;
        case '\t':
          out += '\\t';
          break;
        case '\b':
          out += '\\b';
          break;
        case '\f':
          out += '\\f';
          break;
        case '\u2028':
          out += '\\u2028';
          break;
        case '\u2029':
          out += '\\u2029';
          break;
        default: {
          const code = ch.charCodeAt(0);
          if (code < 0x20 || code === 0x7f) {
            out += `\\x${code.toString(16).padStart(2, '0')}`;
          } else {
            out += ch;
          }
          break;
        }
      }
    }
    return `${out}'`;
  }
  return String(value);
}

/**
 * Formats a schema default value for display inside a `@default` JSDoc tag.
 * @param {unknown} value
 * @returns {string}
 */
export function formatDefaultValue(value) {
  if (typeof value === 'string') {
    return escapeJsDoc(formatLiteral(value));
  }
  return escapeJsDoc(JSON.stringify(value) ?? 'undefined');
}

/**
 * Renders one or more lines into a JSDoc comment block with optional indentation.
 * @param {readonly string[]} lines
 * @param {string} [indent='']
 * @returns {string}
 */
export function formatJsDoc(lines, indent = '') {
  /** @type {string[]} */
  const cleaned = [];
  for (const raw of lines) {
    const text = escapeJsDoc(raw);
    if (!text) {
      continue;
    }
    for (const subline of text.split('\n')) {
      cleaned.push(subline.trimEnd());
    }
  }
  if (cleaned.length === 0) {
    return '';
  }
  if (cleaned.length === 1) {
    return `${indent}/** ${cleaned[0]} */\n`;
  }
  const body = cleaned.map((line) => (line ? `${indent} * ${line}` : `${indent} *`)).join('\n');
  return `${indent}/**\n${body}\n${indent} */\n`;
}

/**
 * Finds the matching closing run of exactly `ticks` backticks starting at `fromIndex`.
 * @param {string} text
 * @param {number} fromIndex
 * @param {number} ticks
 * @returns {number}
 */
function findClosingBacktickRun(text, fromIndex, ticks) {
  let pos = fromIndex;
  while (pos < text.length) {
    const idx = text.indexOf('`', pos);
    if (idx === -1) {
      return -1;
    }
    let run = 0;
    while (idx + run < text.length && text[idx + run] === '`') {
      run += 1;
    }
    if (run === ticks) {
      return idx;
    }
    pos = idx + run;
  }
  return -1;
}

/**
 * Escapes prose text for safe placement inside a GFM Markdown table cell.
 * Collapses whitespace/newlines, escapes pipes, and escapes `<` outside inline backtick spans.
 * @param {unknown} text
 * @returns {string}
 */
export function escapeMarkdownCell(text) {
  const collapsed = String(text).replace(/\s+/g, ' ').trim();
  let out = '';
  let i = 0;
  while (i < collapsed.length) {
    if (collapsed[i] === '`') {
      let ticks = 0;
      while (i + ticks < collapsed.length && collapsed[i + ticks] === '`') {
        ticks += 1;
      }
      const closeIdx = findClosingBacktickRun(collapsed, i + ticks, ticks);
      if (closeIdx !== -1) {
        const span = collapsed.slice(i, closeIdx + ticks);
        out += span.replaceAll('|', '\\|');
        i = closeIdx + ticks;
        continue;
      }
      out += '`'.repeat(ticks);
      i += ticks;
      continue;
    }
    const ch = collapsed[i];
    if (ch === '|') {
      out += '\\|';
    } else if (ch === '<') {
      out += '&lt;';
    } else {
      out += ch;
    }
    i += 1;
  }
  return out;
}

/**
 * Formats a value as inline code inside a GFM Markdown table cell.
 * @param {unknown} text
 * @returns {string}
 */
export function formatMarkdownCode(text) {
  const collapsed = String(text).replace(/\s+/g, ' ').trim();
  const pipeSafe = collapsed.replaceAll('|', '\\|');
  const backtickRuns = pipeSafe.match(/`+/g);
  const maxTicks = backtickRuns ? Math.max(...backtickRuns.map((run) => run.length)) : 0;
  if (maxTicks === 0) {
    return `\`${pipeSafe}\``;
  }
  const fence = '`'.repeat(maxTicks + 1);
  return `${fence} ${pipeSafe} ${fence}`;
}

/**
 * Capitalizes the first character of `str`.
 * @param {string} str
 * @returns {string}
 */
export function capitalize(str) {
  return str ? (str[0]?.toUpperCase() ?? '') + str.slice(1) : '';
}

/**
 * Lowercases the first character of `str`.
 * @param {string} str
 * @returns {string}
 */
export function lowerCamel(str) {
  return str ? (str[0]?.toLowerCase() ?? '') + str.slice(1) : '';
}

/**
 * Converts a category label into a URL/path-safe slug.
 * @param {string} category
 * @returns {string}
 */
export function slugifyCategory(category) {
  return category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Computes the generated TypeScript interface name for a plugin config.
 * @param {string} pluginName
 * @returns {string}
 */
export function pluginConfigInterfaceName(pluginName) {
  return pluginName.split('-').map(capitalize).join('') + 'Config';
}

/** @type {Readonly<Record<string, string>>} */
const RESOURCE_CLASS_OVERRIDES = {
  oauth2: 'OAuth2Resource',
  oauth2Tokens: 'OAuth2TokensResource',
};

/**
 * Computes the generated resource class name for a top-level resource key.
 * @param {string} resourceKey
 * @returns {string}
 */
export function resourceClassName(resourceKey) {
  return RESOURCE_CLASS_OVERRIDES[resourceKey] ?? `${capitalize(resourceKey)}Resource`;
}
