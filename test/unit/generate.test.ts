import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMissingDescriptionNote,
  collectNestedOneOfNotes,
  escapeJsDoc,
  escapeMarkdownCell,
  extractEntityConstraints,
  extractPluginConstraints,
  extractPluginProtocolDetails,
  formatDefaultValue,
  formatEntityCheck,
  formatInterfaceJsDocWithConstraints,
  formatJsDoc,
  formatLiteral,
  formatMarkdownCode,
  generatePluginPageSource,
  generatePluginsSource,
  hasNonNullDefault,
  isRequiredInInput,
  mergeOneOf,
  readJson,
  renderConstraintsMarkdownSection,
  renderForeignAcceptedType,
  renderRecordMembers,
  renderType,
  resourceClassName,
  runGenerate,
  type EntityContext,
  type PluginRecord,
  type SchemaFieldDef,
} from '../../scripts/generate.mjs';
import { normalizeEntityChecks, normalizeSchemaNode } from '../../scripts/record-schemas.mjs';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeEntityContext(uniqueNames: string[] = []): EntityContext {
  return {
    schemas39: new Map(),
    schemas314: new Map(),
    uniqueNameEntities: new Set(uniqueNames),
  };
}

function createTempGeneratorRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'kac-gen-'));
  tempDirs.push(root);

  const schemaRoot39 = join(root, 'schemas', 'kong-3.9');
  const schemaRoot314 = join(root, 'schemas', 'kong-gateway-3.14');
  mkdirSync(join(schemaRoot39, 'entities'), { recursive: true });
  mkdirSync(join(schemaRoot39, 'plugins'), { recursive: true });
  mkdirSync(join(schemaRoot314, 'entities'), { recursive: true });
  mkdirSync(join(schemaRoot314, 'plugins'), { recursive: true });
  mkdirSync(join(root, 'docs', 'plugins', 'logging'), { recursive: true });

  writeFileSync(
    join(root, '.prettierrc.json'),
    JSON.stringify({ tabWidth: 2, singleQuote: true, semi: true, trailingComma: 'all' }),
    'utf8',
  );
  writeFileSync(
    join(root, 'schemas', 'resources.json'),
    JSON.stringify({
      resources: {
        services: { path: 'services', entity: 'services', type: 'Service' },
      },
    }),
    'utf8',
  );
  writeFileSync(
    join(root, 'schemas', 'endpoints.json'),
    JSON.stringify({ special: {}, excluded: {} }),
    'utf8',
  );
  writeFileSync(
    join(root, 'schemas', 'endpoint-notes.json'),
    JSON.stringify({ notes: {} }),
    'utf8',
  );
  writeFileSync(
    join(root, 'schemas', 'plugin-categories.json'),
    JSON.stringify({ plugins: { 'http-log': { category: 'Logging', title: 'HTTP Log' } } }),
    'utf8',
  );
  writeFileSync(
    join(root, 'schemas', 'plugin-examples.json'),
    JSON.stringify({
      plugins: {
        'http-log': {
          config: { http_endpoint: 'https://logs.example.com' },
          scope: 'route',
          update: { patch: { timeout: 5000 }, field: 'timeout', value: 5000 },
        },
      },
    }),
    'utf8',
  );
  writeFileSync(join(schemaRoot39, 'endpoints.json'), JSON.stringify(['/services']), 'utf8');
  writeFileSync(join(schemaRoot314, 'endpoints.json'), JSON.stringify(['/services']), 'utf8');

  const serviceSchema = {
    fields: [
      { id: { type: 'string', auto: true, required: true } },
      { host: { type: 'string', required: true } },
    ],
  };
  writeFileSync(join(schemaRoot39, 'entities', 'services.json'), JSON.stringify(serviceSchema));
  writeFileSync(join(schemaRoot314, 'entities', 'services.json'), JSON.stringify(serviceSchema));

  const pluginSchema = {
    fields: [
      { protocols: { type: 'set', elements: { type: 'string', one_of: ['http', 'https'] } } },
      {
        config: {
          type: 'record',
          required: true,
          fields: [
            { http_endpoint: { type: 'string', required: true } },
            { timeout: { type: 'number', default: 1000 } },
          ],
        },
      },
    ],
  };
  writeFileSync(join(schemaRoot39, 'plugins', 'http-log.json'), JSON.stringify(pluginSchema));
  writeFileSync(join(schemaRoot314, 'plugins', 'http-log.json'), JSON.stringify(pluginSchema));

  return root;
}

describe('generator module and pure helpers', () => {
  it('can be imported without side effects and exports pure helpers', () => {
    expect(typeof renderType).toBe('function');
    expect(typeof isRequiredInInput).toBe('function');
    expect(typeof mergeOneOf).toBe('function');
    expect(typeof escapeJsDoc).toBe('function');
    expect(typeof formatLiteral).toBe('function');
    expect(typeof escapeMarkdownCell).toBe('function');
    expect(typeof formatMarkdownCode).toBe('function');
    expect(typeof runGenerate).toBe('function');
  });

  describe('type mapping', () => {
    it('maps scalar, enum, collection, map, json, and record types', () => {
      const ctx = makeEntityContext(['services']);

      expect(renderType({ type: 'string' }, { type: 'string' }, 'accepted', false, ctx)).toBe(
        'string',
      );
      expect(
        renderType(
          { type: 'string', one_of: ['a', 'b'] },
          { type: 'string', one_of: ['a', 'b', 'c'] },
          'accepted',
          false,
          ctx,
        ),
      ).toBe("'a' | 'b' | 'c'");
      expect(
        renderType(
          { type: 'integer', one_of: [1, 2] },
          { type: 'integer', one_of: [1, 2] },
          'accepted',
          false,
          ctx,
        ),
      ).toBe('1 | 2');
      expect(renderType({ type: 'number' }, { type: 'number' }, 'accepted', false, ctx)).toBe(
        'number',
      );
      expect(renderType({ type: 'boolean' }, { type: 'boolean' }, 'accepted', false, ctx)).toBe(
        'boolean',
      );
      expect(renderType({ type: 'json' }, { type: 'json' }, 'accepted', false, ctx)).toBe(
        'unknown',
      );
      expect(renderType({ type: 'custom' }, { type: 'custom' }, 'accepted', false, ctx)).toBe(
        'unknown',
      );

      expect(
        renderType(
          { type: 'array', elements: { type: 'string' } },
          { type: 'array', elements: { type: 'string' } },
          'accepted',
          false,
          ctx,
        ),
      ).toBe('Array<string>');
      expect(renderType({ type: 'set' }, { type: 'set' }, 'accepted', false, ctx)).toBe(
        'Array<unknown>',
      );
      expect(
        renderType(
          { type: 'map', values: { type: 'integer' } },
          { type: 'map', values: { type: 'integer' } },
          'accepted',
          false,
          ctx,
        ),
      ).toBe('Record<string, number>');
      expect(renderType({ type: 'map' }, { type: 'map' }, 'accepted', false, ctx)).toBe(
        'Record<string, unknown>',
      );
      expect(
        renderType({ type: 'record', abstract: true }, { type: 'record' }, 'accepted', false, ctx),
      ).toBe('Record<string, unknown>');
    });

    it('maps foreign references differently for accepted vs returned payloads', () => {
      const ctx = makeEntityContext(['services', 'routes']);

      expect(renderForeignAcceptedType('consumers', ctx)).toBe(
        '{ id: string } | { username: string }',
      );
      expect(renderForeignAcceptedType('services', ctx)).toBe('{ id: string } | { name: string }');
      expect(renderForeignAcceptedType('certificates', ctx)).toBe('{ id: string }');

      const foreignDef: SchemaFieldDef = { type: 'foreign', reference: 'services' };
      expect(renderType(foreignDef, foreignDef, 'accepted', false, ctx)).toBe(
        '{ id: string } | { name: string }',
      );
      expect(renderType(foreignDef, foreignDef, 'returned', false, ctx)).toBe('{ id: string }');
    });

    it('unions differing per-target Kong types without duplicating identical TS types', () => {
      const ctx = makeEntityContext();
      expect(renderType({ type: 'string' }, { type: 'number' }, 'accepted', false, ctx)).toBe(
        'string | number',
      );
      expect(renderType({ type: 'integer' }, { type: 'number' }, 'accepted', false, ctx)).toBe(
        'number',
      );
    });

    it('renders entity returned/accepted members with optionality, nullability, quotes, and overrides', () => {
      const ctx = makeEntityContext(['services']);
      const rec39: SchemaFieldDef = {
        type: 'record',
        fields: [
          { id: { type: 'string', auto: true, required: true } },
          { created_at: { type: 'integer', auto: true, required: true } },
          { host: { type: 'string', required: true } },
          { 'X-Header': { type: 'string', required: false } },
        ],
        shorthand_fields: [{ legacy: { type: 'string' } }],
      };
      const rec314: SchemaFieldDef = {
        type: 'record',
        fields: [
          { id: { type: 'string', auto: true, required: true } },
          { created_at: { type: 'integer', auto: true, required: true } },
          { host: { type: 'string', required: true } },
          { 'X-Header': { type: 'string', required: false } },
          { only_314: { type: 'boolean', required: true } },
        ],
      };

      const accepted = renderRecordMembers(rec39, rec314, 'accepted', false, ctx, {
        entityName: 'services',
        isTopLevelEntity: true,
      });
      expect(accepted).not.toContain('created_at');
      expect(accepted).toContain('id?: string | null;');
      expect(accepted).toContain('host?: string | null;');
      expect(accepted).toContain('url?: string;');
      expect(accepted).toContain('"X-Header"?: string | null;');
      expect(accepted).toContain('legacy?: string | null;');

      const returned = renderRecordMembers(rec39, rec314, 'returned', false, ctx, {
        entityName: 'services',
        isTopLevelEntity: true,
      });
      expect(returned).toContain('id: string;');
      expect(returned).toContain('created_at: number;');
      expect(returned).toContain('host: string;');
      expect(returned).toContain('"X-Header": string | null;');
      expect(returned).toContain('only_314?: boolean;');
    });
  });

  describe('requiredness rules', () => {
    it('detects non-null defaults including falsy primitives', () => {
      expect(hasNonNullDefault(undefined)).toBe(false);
      expect(hasNonNullDefault({})).toBe(false);
      expect(hasNonNullDefault({ default: undefined })).toBe(false);
      expect(hasNonNullDefault({ default: null })).toBe(false);
      expect(hasNonNullDefault({ default: 0 })).toBe(true);
      expect(hasNonNullDefault({ default: false })).toBe(true);
      expect(hasNonNullDefault({ default: '' })).toBe(true);
    });

    it('requires a scalar field only when required on every target without auto or non-null default', () => {
      const req: SchemaFieldDef = { type: 'string', required: true };
      const reqNullDefault: SchemaFieldDef = { type: 'string', required: true, default: null };
      const reqZeroDefault: SchemaFieldDef = { type: 'number', required: true, default: 0 };
      const reqAuto: SchemaFieldDef = { type: 'string', required: true, auto: true };
      const opt: SchemaFieldDef = { type: 'string', required: false };

      expect(isRequiredInInput(req, req)).toBe(true);
      expect(isRequiredInInput(reqNullDefault, reqNullDefault)).toBe(true);
      expect(isRequiredInInput(req, undefined, false)).toBe(false);
      expect(isRequiredInInput(req, undefined, true)).toBe(true);
      expect(isRequiredInInput(req, opt)).toBe(false);
      expect(isRequiredInInput(req, reqZeroDefault)).toBe(false);
      expect(isRequiredInInput(req, reqAuto)).toBe(false);
    });

    it('treats a concrete record as required only when at least one subfield is required in input', () => {
      const autoPopulatedRecord: SchemaFieldDef = {
        type: 'record',
        required: true,
        fields: [
          { timeout: { type: 'number', required: true, default: 1000 } },
          { note: { type: 'string', required: false } },
        ],
      };
      expect(isRequiredInInput(autoPopulatedRecord, autoPopulatedRecord)).toBe(false);

      const recordWithRequiredSubfield: SchemaFieldDef = {
        type: 'record',
        required: true,
        fields: [
          { timeout: { type: 'number', required: true, default: 1000 } },
          { endpoint: { type: 'string', required: true } },
        ],
      };
      expect(isRequiredInInput(recordWithRequiredSubfield, recordWithRequiredSubfield)).toBe(true);

      const singleTargetRecord: SchemaFieldDef = {
        type: 'record',
        required: true,
        fields: [{ token: { type: 'string', required: true } }],
      };
      expect(isRequiredInInput(undefined, singleTargetRecord, false)).toBe(false);
      expect(isRequiredInInput(undefined, singleTargetRecord, true)).toBe(true);

      const abstractRecord: SchemaFieldDef = { type: 'record', required: true, abstract: true };
      expect(isRequiredInInput(abstractRecord, abstractRecord)).toBe(false);
    });
  });

  describe('per-target one_of merging', () => {
    it('merges values in 3.9 order first and tracks target-exclusive items', () => {
      expect(mergeOneOf(undefined, undefined)).toBeNull();
      expect(mergeOneOf(['a', 'b'], undefined)).toEqual({
        values: ['a', 'b'],
        only39: [],
        only314: [],
      });
      expect(mergeOneOf(undefined, ['x', 'y'])).toEqual({
        values: ['x', 'y'],
        only39: [],
        only314: [],
      });
      expect(mergeOneOf(['http', 'https', 'legacy'], ['https', 'http', 'ws', 'wss'])).toEqual({
        values: ['http', 'https', 'legacy', 'ws', 'wss'],
        only39: ['legacy'],
        only314: ['ws', 'wss'],
      });
    });

    it('collects nested one_of target notes from elements schemas', () => {
      const notes: string[] = [];
      collectNestedOneOfNotes(
        { type: 'array', elements: { type: 'string', one_of: ['a', 'b'] } },
        { type: 'array', elements: { type: 'string', one_of: ['b', 'c'] } },
        notes,
      );
      expect(notes).toEqual([
        "Kong 3.9 only values: `'a'`.",
        "Kong Gateway 3.14 only values: `'c'`.",
      ]);
    });
  });

  describe('escaping helpers', () => {
    it('escapes JSDoc comment terminators and normalizes line breaks', () => {
      expect(escapeJsDoc('before */ after **/ end\r\nline2\rline3')).toBe(
        'before *\\/ after **\\/ end\nline2\nline3',
      );

      const comment = formatJsDoc(['First */ line', 'Second\rline **/ end']);
      expect(comment).toContain('*\\/');
      expect(comment).toContain('**\\/');
      // Only the final closing delimiter of the JSDoc block may contain `*/`.
      const bodyWithoutClosing = comment.slice(0, -' */\n'.length);
      expect(bodyWithoutClosing).not.toContain('*/');

      expect(formatDefaultValue('bad */ default\nline2')).toBe("'bad *\\/ default\\nline2'");
    });

    it('formats single-line TypeScript string literals for quotes, backslashes, and newlines', () => {
      const samples = [
        "single 'quote'",
        'double "quote"',
        'back\\slash',
        'line1\nline2\r\nline3\rline4',
        'tab\tcontrol\x00\x1f\u2028\u2029',
      ];

      for (const sample of samples) {
        const literal = formatLiteral(sample);
        expect(literal).not.toMatch(/[\r\n\u2028\u2029]/);

        const sourceFile = ts.createSourceFile(
          'literal.ts',
          `const x = ${literal};`,
          ts.ScriptTarget.ES2022,
          true,
          ts.ScriptKind.TS,
        );
        const stmt = sourceFile.statements[0];
        expect(stmt && ts.isVariableStatement(stmt)).toBe(true);
        if (stmt && ts.isVariableStatement(stmt)) {
          const init = stmt.declarationList.declarations[0]?.initializer;
          expect(init && ts.isStringLiteral(init)).toBe(true);
          if (init && ts.isStringLiteral(init)) {
            expect(init.text).toBe(sample);
          }
        }
      }
    });

    it('escapes pipes, <, and newlines in Markdown cells while keeping inline code intact', () => {
      const escapedCell = escapeMarkdownCell(
        'Line 1\nLine 2 | <script>alert(1)</script> and `Array<string> | null`',
      );
      expect(escapedCell).not.toContain('\n');
      expect(escapedCell).not.toContain('\r');
      expect(escapedCell).toBe(
        'Line 1 Line 2 \\| &lt;script>alert(1)&lt;/script> and `Array<string> \\| null`',
      );

      // Every `|` in the escaped cell is backslash-escaped so GFM keeps it in one column.
      expect(escapedCell).not.toMatch(/(?<!\\)\|/);
      // Outside inline backticks, no raw `<` remains.
      const withoutInlineCode = escapedCell.replace(/`[^`]*`/g, '');
      expect(withoutInlineCode).not.toContain('<');

      const codeUnion = formatMarkdownCode("'a' | 'b'");
      expect(codeUnion).toBe("`'a' \\| 'b'`");

      const codeGeneric = formatMarkdownCode('Array<string>');
      expect(codeGeneric).toBe('`Array<string>`');

      const codeWithBackticks = formatMarkdownCode('val `a` | ``b``\nc');
      expect(codeWithBackticks).toBe('``` val `a` \\| ``b`` c ```');
      expect(codeWithBackticks).not.toMatch(/(?<!\\)\|/);
    });
  });

  describe('error reporting and write atomicity', () => {
    it('names the file path when JSON parsing fails', async () => {
      const root = mkdtempSync(join(tmpdir(), 'kac-bad-json-'));
      tempDirs.push(root);
      const badFile = join(root, 'broken.json');
      writeFileSync(badFile, '{ not valid json', 'utf8');

      await expect(readJson(badFile)).rejects.toThrow(badFile);
    });

    it('fails with the offending file path when a schema JSON file is malformed during runGenerate', async () => {
      const root = createTempGeneratorRepo();
      const badPluginFile = join(root, 'schemas', 'kong-3.9', 'plugins', 'http-log.json');
      writeFileSync(badPluginFile, '{ broken', 'utf8');

      await expect(runGenerate({ repoRoot: root })).rejects.toThrow(badPluginFile);
      expect(existsSync(join(root, 'src', 'generated', 'plugins.ts'))).toBe(false);
    });

    it('writes nothing and deletes no existing files if rendering or formatting fails', async () => {
      const root = createTempGeneratorRepo();
      const targetPlugins = join(root, 'src', 'generated', 'plugins.ts');
      const staleDoc = join(root, 'docs', 'plugins', 'logging', 'stale.md');
      mkdirSync(join(root, 'src', 'generated'), { recursive: true });
      writeFileSync(targetPlugins, '// sentinel\n', 'utf8');
      writeFileSync(staleDoc, '# stale\n', 'utf8');

      let calls = 0;
      await expect(
        runGenerate({
          repoRoot: root,
          formatOutput: (raw) => {
            calls += 1;
            if (calls === 3) {
              return Promise.reject(new Error('simulated formatter failure'));
            }
            return Promise.resolve(raw);
          },
        }),
      ).rejects.toThrow('simulated formatter failure');

      expect(readFileSync(targetPlugins, 'utf8')).toBe('// sentinel\n');
      expect(existsSync(join(root, 'src', 'generated', 'entities.ts'))).toBe(false);
      expect(existsSync(staleDoc)).toBe(true);
    });
  });

  describe('entity_checks normalization and constraint rendering', () => {
    it('normalizes entity_checks deterministically across unordered lists and check ordering', () => {
      const a = normalizeEntityChecks([
        {
          conditional: {
            if_field: 'protocol',
            if_match: { one_of: ['udp', 'tcp'] },
            then_field: 'path',
            then_match: { eq: null },
          },
        },
        { at_least_one_of: ['year', 'second', 'minute'] },
        { custom_entity_check: { field_sources: ['z', 'a'] } },
      ]);
      const b = normalizeEntityChecks([
        { custom_entity_check: { field_sources: ['a', 'z'] } },
        { at_least_one_of: ['minute', 'year', 'second'] },
        {
          conditional: {
            if_field: 'protocol',
            if_match: { one_of: ['tcp', 'udp'] },
            then_field: 'path',
            then_match: { eq: null },
          },
        },
      ]);

      expect(a).toEqual(b);
      expect(a).toEqual([
        { at_least_one_of: ['minute', 'second', 'year'] },
        {
          conditional: {
            if_field: 'protocol',
            if_match: { one_of: ['tcp', 'udp'] },
            then_field: 'path',
            then_match: { eq: null },
          },
        },
        { custom_entity_check: { field_sources: ['a', 'z'] } },
      ]);

      const stripped = normalizeSchemaNode(
        {
          type: 'record',
          entity_checks: [{ at_least_one_of: ['b', 'a'] }],
          fields: [{ a: { type: 'string' } }],
        },
        true,
      );
      expect(stripped).not.toHaveProperty('entity_checks');
    });

    it('renders all eight known check kinds and omits then_err placeholders', () => {
      expect(
        formatEntityCheck({ at_least_one_of: ['config.a', 'config.b'] }, '', true),
      ).toMatchObject({
        kind: 'sentence',
        sentence: 'At least one of `a` or `b` must be set.',
      });
      expect(formatEntityCheck({ at_least_one_of: ['config.a'] }, '', true)).toMatchObject({
        kind: 'sentence',
        sentence: '`a` must be set.',
      });
      expect(formatEntityCheck({ only_one_of: ['config.a', 'config.b'] }, '', true)).toMatchObject({
        kind: 'sentence',
        sentence: 'Only one of `a` or `b` may be set.',
      });
      expect(formatEntityCheck({ mutually_exclusive: ['a', 'b'] }, 'nested', false)).toMatchObject({
        kind: 'sentence',
        sentence: '`nested.a` and `nested.b` cannot be set together.',
      });
      expect(
        formatEntityCheck({ mutually_required: ['a', 'b', 'c'] }, 'llm.gemini', false),
      ).toMatchObject({
        kind: 'sentence',
        sentence:
          '`llm.gemini.a`, `llm.gemini.b`, and `llm.gemini.c` must all be set together when any of them is set.',
      });
      expect(formatEntityCheck({ distinct: ['a', 'b'] }, '', false)).toMatchObject({
        kind: 'sentence',
        sentence: '`a` and `b` must have distinct values.',
      });
      expect(
        formatEntityCheck({ custom_entity_check: { field_sources: ['config.storage'] } }, '', true),
      ).toMatchObject({
        kind: 'sentence',
        sentence: 'Kong runs an additional validation on `storage`.',
      });
      expect(
        formatEntityCheck(
          {
            conditional: {
              if_field: 'config.policy',
              if_match: { eq: 'redis' },
              then_field: 'config.redis.host',
              then_match: { required: true },
              then_err: 'must set %s',
            },
          },
          '',
          true,
        ),
      ).toMatchObject({
        kind: 'sentence',
        sentence: "When `policy` equals `'redis'`, `redis.host` is required.",
      });
      expect(
        formatEntityCheck(
          {
            conditional_at_least_one_of: {
              if_field: 'model.provider',
              if_match: { one_of: ['azure'] },
              then_at_least_one_of: ['model.options.azure_instance'],
              then_err: 'must set %s for azure provider',
            },
          },
          'llm',
          false,
        ),
      ).toMatchObject({
        kind: 'sentence',
        sentence:
          "When `llm.model.provider` equals `'azure'`, `llm.model.options.azure_instance` must be set.",
      });
      expect(
        formatEntityCheck(
          {
            conditional_at_least_one_of: {
              if_field: 'model.provider',
              if_match: { one_of: ['azure'] },
              then_at_least_one_of: [
                'model.options.azure_instance',
                'model.options.azure_api_version',
              ],
              then_err: 'must set %s for azure provider',
            },
          },
          'llm',
          false,
        ),
      ).toMatchObject({
        kind: 'sentence',
        sentence:
          "When `llm.model.provider` equals `'azure'`, at least one of `llm.model.options.azure_instance` or `llm.model.options.azure_api_version` must be set.",
      });
    });

    it('collects root and nested constraints across record, elements, and values and handles unknown fallbacks', () => {
      const schema: SchemaFieldDef = {
        entity_checks: [{ at_least_one_of: ['config.a', 'config.b'] }],
        fields: [
          {
            config: {
              type: 'record',
              entity_checks: [{ mutually_required: ['x', 'y'] }],
              fields: [
                {
                  items: {
                    type: 'array',
                    elements: {
                      type: 'record',
                      entity_checks: [{ only_one_of: ['left', 'right'] }],
                    },
                  },
                },
                {
                  limits: {
                    type: 'map',
                    values: {
                      type: 'record',
                      entity_checks: [{ future_rule: ['k'] }],
                    },
                  },
                },
              ],
            },
          },
        ],
      };

      const pluginConstraints = extractPluginConstraints(schema);
      expect(pluginConstraints.map((c) => c.kind)).toEqual([
        'sentence',
        'sentence',
        'sentence',
        'code',
      ]);
      expect(pluginConstraints[0]?.sentence).toBe('At least one of `a` or `b` must be set.');
      expect(pluginConstraints[1]?.sentence).toBe(
        '`x` and `y` must be set together when any of them is set.',
      );
      expect(pluginConstraints[2]?.sentence).toBe(
        'Only one of `items[].left` or `items[].right` may be set.',
      );

      const md = renderConstraintsMarkdownSection(pluginConstraints);
      expect(md).toContain('## Constraints');
      expect(md).toContain('Kong 3.9');
      expect(md).toContain('```json');
      expect(md).toContain('"future_rule"');

      expect(renderConstraintsMarkdownSection([])).toBe('');
      expect(formatInterfaceJsDocWithConstraints('Summary.', [])).toBe('/** Summary. */\n');
      expect(formatInterfaceJsDocWithConstraints('Summary.', pluginConstraints)).toContain(
        ' * Constraints (Kong 3.9):\n',
      );

      const entityConstraints = extractEntityConstraints({
        entity_checks: [{ distinct: ['a', 'b'] }],
        fields: [{ nested: { type: 'record', entity_checks: [{ at_least_one_of: ['p', 'q'] }] } }],
      });
      expect(entityConstraints.map((c) => c.sentence)).toEqual([
        '`a` and `b` must have distinct values.',
        'At least one of `nested.p` or `nested.q` must be set.',
      ]);
    });

    it('builds missing-description notes only when rows lack descriptions', () => {
      const url = 'https://developer.konghq.com/plugins/rate-limiting/';
      expect(
        buildMissingDescriptionNote(
          [
            {
              field: '`a`',
              type: '`string`',
              required: 'No',
              defaultVal: '—',
              description: 'Desc.',
            },
          ],
          url,
        ),
      ).toBe('');

      const both = buildMissingDescriptionNote(
        [
          {
            field: '`a`',
            type: '`string`',
            required: 'No',
            defaultVal: '—',
            description: 'Kong Gateway 3.14 only.',
          },
          { field: '`b`', type: '`string`', required: 'No', defaultVal: '—', description: '—' },
        ],
        url,
      );
      expect(both).toContain('structure only');
      expect(both).toContain(url);

      const only314 = buildMissingDescriptionNote(
        [
          {
            field: '`a`',
            type: '`string`',
            required: 'No',
            defaultVal: '—',
            description: 'Kong Gateway 3.14 only.',
          },
        ],
        url,
      );
      expect(only314).toContain('structure only');
      expect(only314).toContain(url);

      const onlyDash = buildMissingDescriptionNote(
        [{ field: '`b`', type: '`string`', required: 'No', defaultVal: '—', description: '—' }],
        url,
      );
      expect(onlyDash).toContain('carry no prose');
      expect(onlyDash).toContain(url);
    });

    it('computes common protocols, protocolsByTarget, OAuth2 resource names, and ReturnedPluginConfigs', async () => {
      expect(resourceClassName('oauth2')).toBe('OAuth2Resource');
      expect(resourceClassName('oauth2Tokens')).toBe('OAuth2TokensResource');
      expect(resourceClassName('services')).toBe('ServicesResource');

      const s39: SchemaFieldDef = {
        fields: [
          {
            protocols: {
              type: 'set',
              elements: { type: 'string', one_of: ['grpc', 'http', 'https'] },
            },
          },
        ],
      };
      const s314: SchemaFieldDef = {
        fields: [
          {
            protocols: {
              type: 'set',
              elements: { type: 'string', one_of: ['http', 'https', 'ws', 'wss'] },
            },
          },
        ],
      };
      expect(extractPluginProtocolDetails(s39, s314)).toEqual({
        protocols: ['http', 'https'],
        protocolsByTarget: {
          'kong-3.9': ['grpc', 'http', 'https'],
          'kong-gateway-3.14': ['http', 'https', 'ws', 'wss'],
        },
      });

      const ctx = makeEntityContext();
      const pluginRec: PluginRecord = {
        name: 'demo-plugin',
        category: 'Traffic Control',
        categorySlug: 'traffic-control',
        title: 'Demo Plugin',
        targets: ['kong-3.9', 'kong-gateway-3.14'],
        scopes: ['global', 'route'],
        protocols: ['http', 'https'],
        protocolsByTarget: {
          'kong-3.9': ['http', 'https'],
          'kong-gateway-3.14': ['http', 'https', 'ws', 'wss'],
        },
        requiresConfig: true,
        config39: {
          type: 'record',
          required: true,
          fields: [
            { endpoint: { type: 'string', required: true } },
            { timeout: { type: 'number', required: false, default: 1000 } },
          ],
        },
        config314: {
          type: 'record',
          required: true,
          fields: [
            { endpoint: { type: 'string', required: true } },
            { timeout: { type: 'number', required: false, default: 1000 } },
            { extra_314: { type: 'boolean', required: false } },
          ],
        },
        constraints: [],
      };

      const pluginsTs = generatePluginsSource([pluginRec], ctx);
      expect(pluginsTs).toContain('export interface ReturnedPluginConfigs');
      expect(pluginsTs).toContain("export type RequiredConfigPluginName = 'demo-plugin';");
      expect(pluginsTs).toContain('extra_314?: boolean | null;');
      expect(pluginsTs).toContain("\"kong-gateway-3.14\": ['http', 'https', 'ws', 'wss']");

      const noRequiredPluginsTs = generatePluginsSource(
        [{ ...pluginRec, requiresConfig: false }],
        ctx,
      );
      expect(noRequiredPluginsTs).toContain('export type RequiredConfigPluginName = never;');

      const md = await generatePluginPageSource(
        pluginRec,
        {
          config: { endpoint: 'https://example.com' },
          scope: 'global',
          update: { patch: {}, field: 'endpoint', value: 'https://example.com' },
        },
        ctx,
        { singleQuote: true },
      );
      expect(md).toContain(
        '- **Protocols:** `http`, `https` (Kong Gateway 3.14 also: `ws`, `wss`)',
      );
    });
  });
});
