import { CallHbs, type RequestBodyType } from 'dff-util';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fetchText, HBS_BASE, loadTypeMapping, outputName, templateName, type FetchText, type MappingRow } from './mapping';
import { isSharedLibType, prepareSharedLibData, sharedLibInPlace } from './shared-lib';

export type HbsData = RequestBodyType;

export type GenerateResult = {
  created: string[];
  skipped: string[];
};

export type GenerateDeps = {
  fetchText?: FetchText;
  render?: (template: string, data: HbsData) => string | Promise<string>;
};

export async function generateHbs(
  type: string,
  data: HbsData,
  cwd: string,
  deps: GenerateDeps = {},
): Promise<GenerateResult> {
  const getText = deps.fetchText ?? fetchText;
  const render = deps.render ?? renderHbs;
  const rows = await loadTypeMapping(type, getText);
  if (!rows.length) throw new Error(`Unknown type: ${type}. Run list to see available hbs commands.`);
  const root = resolve(cwd);
  const values = isSharedLibType(type) ? prepareSharedLibData(type, data) : data;
  // shared-lib: when cwd is already the project folder (module-name[-type], tenant-module-name[-type]),
  // the leading <app> folder of each mapped path is dropped so the files land in cwd.
  const inPlace = isSharedLibType(type) && sharedLibInPlace(values, root) ? String(values.app) : undefined;
  const planned = await Promise.all(rows.map(row => planFile(row, values, root, getText, render, inPlace)));

  for (const file of planned) await assertSafePath(root, file.path, file.relative);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const file of planned) {
    if (!file.overwrite && await Bun.file(file.path).exists()) {
      skipped.push(file.relative);
      continue;
    }
    await Bun.write(file.path, file.content);
    created.push(file.relative);
  }
  return { created, skipped };
}

export function parseData(raw: string): HbsData {
  const text = raw.trim();
  if (!text) return {};
  const parsed = tryJson(text);
  if (parsed.ok) return asData(parsed.value);

  const quoted = text.replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":');
  const parsedQuoted = tryJson(quoted);
  if (parsedQuoted.ok) return asObject(parsedQuoted.value);

  return stringData(text);
}

export function hbsTypeFromCommand(command: string): string | undefined {
  if (!command.startsWith('hbs-')) return;
  const type = command.slice('hbs-'.length);
  return type || undefined;
}

async function renderHbs(template: string, data: HbsData): Promise<string> {
  const result = await CallHbs(template, data);
  if (typeof result !== 'string') throw new Error('HBS rendering returned multiple results.');
  return result;
}

async function planFile(
  row: MappingRow,
  data: HbsData,
  root: string,
  getText: FetchText,
  render: (template: string, data: HbsData) => string | Promise<string>,
  inPlace?: string,
) {
  const source = `${HBS_BASE}/${row.type}/${templateName(row)}.hbs`;
  const template = await getText(source);
  const content = row.hbs ? await render(template, data) : template;
  const rendered = row.path.includes('{{') ? await render(row.path, data) : row.path;
  const path = inPlace ? stripAppFolder(rendered, inPlace) : rendered;
  const prefix = row.prefix.includes('{{') ? await render(row.prefix, data) : row.prefix;
  if (/[\\/]/.test(prefix)) throw new Error(`Prefix must not contain path separators: ${prefix}`);
  const relativePath = join(path, `${prefix}${outputName(row)}`);
  return { ...row, content, relative: relativePath, path: join(root, relativePath) };
}

/** "<app>" -> ".", "<app>/src/a" -> "src/a"; other paths are kept. */
function stripAppFolder(path: string, app: string): string {
  const parts = path.split(/[\\/]/).filter(part => part && part !== '.');
  if (parts[0] !== app) return path;
  return parts.length > 1 ? parts.slice(1).join('/') : '.';
}

async function assertSafePath(root: string, path: string, name: string) {
  const relativePath = relative(root, path);
  if (!relativePath || relativePath.startsWith('..') || relativePath.split(sep).includes('..')) {
    throw new Error(`Refusing to write outside the project: ${name}`);
  }
  let current = root;
  for (const part of relative(root, dirname(path)).split(/[\\/]/).filter(Boolean)) {
    current = join(current, part);
    const dir = Bun.file(current);
    if (!await dir.exists()) continue;
    const stat = await dir.stat();
    if (!stat.isDirectory()) throw new Error(`Unsafe directory: ${current}`);
  }
  const dest = Bun.file(path);
  if (await dest.exists()) {
    const stat = await dest.stat();
    if (!stat.isFile()) throw new Error(`Not a regular file: ${name}`);
  }
}

function asObject(value: unknown): HbsData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Data must be a JSON object.');
  }
  return value as HbsData;
}

function asData(value: unknown): HbsData {
  return typeof value === 'string' ? stringData(value) : asObject(value);
}

function stringData(value: string): HbsData {
  const keys = ['tenant', 'module', 'name', 'type'] as const;
  const parts = value.split(':');
  if (parts.length === 1) return { name: value };
  if (parts.length > keys.length || parts.some(part => !part)) {
    throw new Error('String data must be a name or tenant:module[:name[:type]].');
  }
  return Object.fromEntries(parts.map((part, index) => [keys[index], part])) as HbsData;
}

function tryJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}
