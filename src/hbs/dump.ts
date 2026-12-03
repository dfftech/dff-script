import { CsvToJson } from 'dff-util';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fetchText, HBS_BASE, type FetchText } from './mapping';
export const TREE_URL = 'https://api.github.com/repos/dfftech/sss-hbs/git/trees/main?recursive=1';
export type FetchBytes = (url: string) => Promise<Uint8Array>;
export type DumpDeps = { fetchText?: FetchText; fetchBytes?: FetchBytes };
export type DumpRow = { id: string; path: string };
export type DumpResult = { created: string[]; skipped: string[] };
export async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  return new Uint8Array(await response.arrayBuffer());
}
export function dumpIdFromCommand(command: string): string | undefined {
  if (!command.startsWith('dump-')) return;
  return command.slice('dump-'.length) || undefined;
}
/** dump.csv (header: id,path): id -> folder or file inside sss-hbs. */
export function parseDump(csv: string): DumpRow[] {
  const data = CsvToJson(csv);
  if (!data.length) throw new Error('dump.csv has no rows.');
  if (Object.keys(data[0]!).join(',') !== 'id,path') throw new Error('Unexpected dump.csv header. Expected id,path.');
  return data.map(row => ({ id: String(row.id ?? '').trim(), path: String(row.path ?? '').trim() })).filter(row => row.id && row.path);
}
export async function loadDump(getText: FetchText = fetchText): Promise<DumpRow[]> {
  return parseDump(await getText(`${HBS_BASE}/dump.csv`));
}
/**
 * Copies the folder (with its sub-folders) or the single file that `dump.csv` maps to `id`
 * into the same relative path under `cwd`. A missing folder is created; files that already
 * exist are left in place.
 */
export async function dumpPath(id: string, cwd: string, deps: DumpDeps = {}): Promise<DumpResult> {
  const getText = deps.fetchText ?? fetchText;
  const getBytes = deps.fetchBytes ?? fetchBytes;
  const row = (await loadDump(getText)).find(item => item.id === id);
  if (!row) throw new Error(`Unknown dump id: ${id}. Run list to see available dump commands.`);
  const path = row.path.replace(/^\.?\/+|\/+$/g, '');
  if (!path || isAbsolute(row.path) || path.split('/').includes('..')) throw new Error(`Unsafe dump path: ${row.path}`);
  const tree = JSON.parse(await getText(TREE_URL)) as { tree?: { path: string; type: string }[]; truncated?: boolean };
  if (!tree.tree || tree.truncated) throw new Error('Could not read the sss-hbs file list.');
  const files = tree.tree
    .filter(item => item.type === 'blob' && (item.path === path || item.path.startsWith(`${path}/`)))
    .map(item => item.path)
    .filter(file => file.split('/').pop() !== '.DS_Store');
  if (!files.length) throw new Error(`Nothing to dump: ${path} has no files in sss-hbs.`);
  const root = resolve(cwd);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const target = join(root, file);
    if (!target.startsWith(root + sep)) throw new Error(`Unsafe dump path: ${file}`);
    if (await Bun.file(target).exists()) {
      skipped.push(file);
      continue;
    }
    await Bun.write(target, await getBytes(`${HBS_BASE}/${file.split('/').map(encodeURIComponent).join('/')}`));
    created.push(file);
  }
  return { created, skipped };
}
