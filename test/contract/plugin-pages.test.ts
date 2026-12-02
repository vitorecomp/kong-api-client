import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  extractEntityConstraints,
  extractPluginConstraints,
  type SchemaFieldDef,
} from '../../scripts/generate.mjs';
import { normalizeSchemaNode, sortKeysDeep } from '../../scripts/record-schemas.mjs';
import { PLUGINS, type PluginName } from '../../src/generated/plugins.js';

interface PluginCategoryEntry {
  category: string;
  title: string;
}

interface PluginCategoriesFile {
  plugins: Record<string, PluginCategoryEntry>;
}

interface PluginExampleEntry {
  scope: string;
  config: Record<string, unknown>;
}

interface PluginExamplesFile {
  plugins: Record<string, PluginExampleEntry>;
}

function readJson<T>(relativePath: string): T {
  const raw = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  return JSON.parse(raw) as T;
}

function slugifyCategory(category: string): string {
  return category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function listRecordedPlugins(): string[] {
  return readdirSync(new URL('../../schemas/kong-3.9/plugins/', import.meta.url))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .sort();
}

function listRecordedEntities(): string[] {
  return readdirSync(new URL('../../schemas/kong-3.9/entities/', import.meta.url))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .sort();
}

function listMarkdownFilesRecursive(dirUrl: URL, prefix = ''): string[] {
  const entries = readdirSync(dirUrl, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...listMarkdownFilesRecursive(new URL(`${entry.name}/`, dirUrl), rel));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(rel);
    }
  }
  return files.sort();
}

function evalLiteralExpression(node: ts.Expression): unknown {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  ) {
    return -Number(node.operand.text);
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) {
    return true;
  }
  if (node.kind === ts.SyntaxKind.FalseKeyword) {
    return false;
  }
  if (node.kind === ts.SyntaxKind.NullKeyword) {
    return null;
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.map((elem) => evalLiteralExpression(elem));
  }
  if (ts.isObjectLiteralExpression(node)) {
    const out: Record<string, unknown> = {};
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop)) {
        throw new Error(`Expected property assignment in example object literal`);
      }
      const key =
        ts.isIdentifier(prop.name) ||
        ts.isStringLiteral(prop.name) ||
        ts.isNumericLiteral(prop.name)
          ? prop.name.text
          : null;
      if (key === null) {
        throw new Error(`Unsupported property name in example object literal`);
      }
      out[key] = evalLiteralExpression(prop.initializer);
    }
    return out;
  }
  throw new Error(`Unsupported expression kind in example literal: ${ts.SyntaxKind[node.kind]}`);
}

interface ParsedEnableExample {
  pluginName: string;
  options: Record<string, unknown>;
}

function extractEnableExample(markdown: string, pagePath: string): ParsedEnableExample {
  const match = /```ts\n([\s\S]*?)\n```/.exec(markdown);
  if (!match?.[1]) {
    throw new Error(`No TypeScript code block found in ${pagePath}`);
  }

  const sourceFile = ts.createSourceFile(
    `${pagePath}.ts`,
    match[1],
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  );

  let found: ParsedEnableExample | undefined;

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'enable' &&
      node.arguments.length === 2
    ) {
      const [nameArg, optionsArg] = node.arguments;
      if (nameArg && optionsArg) {
        const pluginName = evalLiteralExpression(nameArg);
        const options = evalLiteralExpression(optionsArg);
        if (
          typeof pluginName === 'string' &&
          options !== null &&
          typeof options === 'object' &&
          !Array.isArray(options)
        ) {
          found = { pluginName, options: options as Record<string, unknown> };
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  if (!found) {
    throw new Error(`Could not find kong.plugins.enable(...) call in ${pagePath}`);
  }
  return found;
}

describe('generated plugin reference pages contract', () => {
  const recordedPlugins = listRecordedPlugins();
  const categoriesFile = readJson<PluginCategoriesFile>('../../schemas/plugin-categories.json');
  const examplesFile = readJson<PluginExamplesFile>('../../schemas/plugin-examples.json');
  const docsPluginsDir = new URL('../../docs/plugins/', import.meta.url);
  const actualMarkdownFiles = listMarkdownFilesRecursive(docsPluginsDir);

  it('has a page for every recorded plugin and no page for any unrecorded plugin', () => {
    const expectedPages = recordedPlugins.map((name) => {
      const meta = categoriesFile.plugins[name];
      expect(meta, `missing category metadata for ${name}`).toBeDefined();
      return `${slugifyCategory(meta!.category)}/${name}.md`;
    });

    const expectedAllFiles = ['index.md', ...expectedPages].sort();
    expect(actualMarkdownFiles).toEqual(expectedAllFiles);
  });

  it('links every plugin page from docs/plugins/index.md', () => {
    const indexMd = readFileSync(new URL('index.md', docsPluginsDir), 'utf8');
    expect(
      indexMd.startsWith('---\ntitle: All Plugins\ngroup: Plugins\ncategory: Overview\n---\n'),
    ).toBe(true);

    for (const name of recordedPlugins) {
      const meta = categoriesFile.plugins[name]!;
      const relLink = `./${slugifyCategory(meta.category)}/${name}.md`;
      expect(indexMd, `docs/plugins/index.md should link ${relLink}`).toContain(
        `[${meta.title}](${relLink})`,
      );
    }
  });

  it('embeds front matter, metadata, Kong docs link, and exact example config on every plugin page', () => {
    for (const name of recordedPlugins as PluginName[]) {
      const meta = categoriesFile.plugins[name]!;
      const example = examplesFile.plugins[name]!;
      const info = PLUGINS[name];
      const relPath = `${slugifyCategory(meta.category)}/${name}.md`;
      const md = readFileSync(new URL(relPath, docsPluginsDir), 'utf8');

      // Front matter with title, group, and category
      expect(md.startsWith('---\n')).toBe(true);
      expect(md).toContain(`title: ${meta.title}\n`);
      expect(md).toContain('group: Plugins\n');
      expect(md).toContain(`category: ${meta.category}\n`);

      // Required page metadata
      expect(md).toContain(`**Category:** ${meta.category}`);
      expect(md).toContain(`https://developer.konghq.com/plugins/${name}/`);
      for (const target of info.targets) {
        expect(md).toContain(`\`${target}\``);
      }
      for (const scope of info.scopes) {
        expect(md).toContain(`\`${scope}\``);
      }
      for (const protocol of info.protocols) {
        expect(md).toContain(`\`${protocol}\``);
      }
      for (const [target, targetProtocols] of Object.entries(info.protocolsByTarget)) {
        for (const protocol of targetProtocols) {
          expect(md).toContain(`\`${protocol}\``);
        }
        if (target === 'kong-gateway-3.14') {
          const commonSet = new Set(info.protocols);
          const extra = targetProtocols.filter((p) => !commonSet.has(p));
          if (extra.length > 0) {
            expect(md).toContain('Kong Gateway 3.14 also:');
          }
        }
      }
      expect(md).toContain('| Field');

      // Example call matches schemas/plugin-examples.json exactly
      const parsed = extractEnableExample(md, relPath);
      expect(parsed.pluginName).toBe(name);
      expect(parsed.options.config).toEqual(example.config);

      const isGlobalOnly = info.scopes.length === 1 && info.scopes[0] === 'global';
      if (isGlobalOnly) {
        expect(parsed.options.on).toBeUndefined();
      } else {
        expect(parsed.options.on).toEqual({ route: 'my-route' });
      }
    }
  });

  it('contains no markdown links targeting # fragments in generated pages or generated JSDoc', () => {
    const hashLinkRe = /\]\(#[^)]*\)/;

    for (const relPath of actualMarkdownFiles) {
      const md = readFileSync(new URL(relPath, docsPluginsDir), 'utf8');
      expect(md, `docs/plugins/${relPath} must not contain # fragment links`).not.toMatch(
        hashLinkRe,
      );
    }

    const generatedDir = new URL('../../src/generated/', import.meta.url);
    const generatedTsFiles = readdirSync(generatedDir)
      .filter((file) => file.endsWith('.ts'))
      .sort();
    expect(generatedTsFiles.length).toBeGreaterThan(0);

    for (const file of generatedTsFiles) {
      const source = readFileSync(new URL(file, generatedDir), 'utf8');
      const jsdocBlocks = source.match(/\/\*\*[\s\S]*?\*\//g) ?? [];
      for (const block of jsdocBlocks) {
        expect(block, `src/generated/${file} JSDoc must not contain # fragment links`).not.toMatch(
          hashLinkRe,
        );
      }
    }

    const correlationIdDoc = readFileSync(
      new URL('transformations/correlation-id.md', docsPluginsDir),
      'utf8',
    );
    expect(correlationIdDoc).toContain(
      '[Generators](https://developer.konghq.com/plugins/correlation-id/)',
    );
    const pluginsTs = readFileSync(new URL('plugins.ts', generatedDir), 'utf8');
    expect(pluginsTs).toContain(
      '[Generators](https://developer.konghq.com/plugins/correlation-id/)',
    );
  });

  it('renders every Kong 3.9 entity_check as a sentence without falling back to code blocks and keeps 3.9 recordings normalized', () => {
    let pluginCheckCount = 0;
    for (const name of recordedPlugins) {
      const schemaPath = new URL(`../../schemas/kong-3.9/plugins/${name}.json`, import.meta.url);
      const raw = readFileSync(schemaPath, 'utf8');
      const schema = JSON.parse(raw) as SchemaFieldDef;

      const renormalized = `${JSON.stringify(
        sortKeysDeep(normalizeSchemaNode(schema, false)),
        null,
        2,
      )}\n`;
      expect(renormalized, `schemas/kong-3.9/plugins/${name}.json is not normalized`).toBe(raw);

      const constraints = extractPluginConstraints(schema);
      pluginCheckCount += constraints.length;
      for (const constraint of constraints) {
        expect(constraint.kind, `${name} fell back to code block for ${constraint.checkType}`).toBe(
          'sentence',
        );
      }

      const meta = categoriesFile.plugins[name]!;
      const md = readFileSync(
        new URL(`${slugifyCategory(meta.category)}/${name}.md`, docsPluginsDir),
        'utf8',
      );
      if (constraints.length > 0) {
        expect(md).toContain('## Constraints');
        expect(md).toContain('Kong 3.9');
      } else {
        expect(md).not.toContain('## Constraints');
      }

      const dataRows = md.split(/\r?\n/).filter((line) => line.startsWith('| `'));
      const hasRowsWithoutDesc = dataRows.some((line) => {
        const descCell = line.split('|').slice(-2, -1)[0]?.trim();
        return descCell === 'Kong Gateway 3.14 only.' || descCell === '—';
      });
      const hasNote = md.includes('> [!NOTE]');
      if (hasRowsWithoutDesc) {
        expect(hasNote, `${name} should explain missing row descriptions near the top`).toBe(true);
        expect(md.indexOf('> [!NOTE]')).toBeLessThan(md.indexOf('## Example'));
      } else {
        expect(hasNote, `${name} has descriptions on every row`).toBe(false);
      }
    }
    expect(pluginCheckCount).toBe(76);

    const entityFiles = listRecordedEntities();
    let entityCheckCount = 0;
    for (const entity of entityFiles) {
      const schemaPath = new URL(`../../schemas/kong-3.9/entities/${entity}.json`, import.meta.url);
      const raw = readFileSync(schemaPath, 'utf8');
      const schema = JSON.parse(raw) as SchemaFieldDef;

      const renormalized = `${JSON.stringify(
        sortKeysDeep(normalizeSchemaNode(schema, false)),
        null,
        2,
      )}\n`;
      expect(renormalized, `schemas/kong-3.9/entities/${entity}.json is not normalized`).toBe(raw);

      const constraints = extractEntityConstraints(schema);
      entityCheckCount += constraints.length;
      for (const constraint of constraints) {
        expect(
          constraint.kind,
          `entity ${entity} fell back to code block for ${constraint.checkType}`,
        ).toBe('sentence');
      }
    }
    expect(entityCheckCount).toBe(37);
  });
});
