import { CsvToJson } from 'dff-util';

export const HBS_BASE = 'https://raw.githubusercontent.com/dfftech/sss-hbs/main';

export type MappingRow = {
  type: string;
  path: string;
  name: string;
  prefix: string;
  overwrite: boolean;
  hbs: boolean;
};

export type FetchText = (url: string) => Promise<string>;

export async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  return response.text();
}

export function parseMapping(csv: string): MappingRow[] {
  const data = CsvToJson(csv);
  if (!data.length) throw new Error('Mapping file has no rows.');
  const header = Object.keys(data[0]!).join(',');
  if (header !== 'type,path,name,prefix,overwrite,hbs') {
    throw new Error('Unexpected mapping file header. Expected type,path,name,prefix,overwrite,hbs.');
  }
  return data.map((row, index) => {
    const type = cell(row.type);
    const path = cell(row.path);
    const name = cell(row.name);
    if (!type || !path || !name) throw new Error(`Invalid mapping row ${index + 2}: type, path, and name are required.`);
    return {
      type,
      path,
      name,
      prefix: cell(row.prefix),
      overwrite: flag(row.overwrite, 'overwrite', index + 2),
      hbs: flag(row.hbs, 'hbs', index + 2),
    };
  });
}

/** The optional top-level mapping.csv (types without their own <type>/mapping.csv). Missing file = no rows. */
export async function loadMapping(getText: FetchText = fetchText): Promise<MappingRow[]> {
  const csv = await optionalText(getText, `${HBS_BASE}/mapping.csv`);
  return csv ? parseMapping(csv) : [];
}

/** Rows of one type: from the type's own file <type>/mapping.csv (same columns), else from mapping.csv. */
export async function loadTypeMapping(type: string, getText: FetchText = fetchText): Promise<MappingRow[]> {
  const own = await optionalText(getText, `${HBS_BASE}/${type}/mapping.csv`);
  if (own) {
    const rows = parseMapping(own).filter(row => row.type === type);
    if (rows.length) return rows;
  }
  return (await loadMapping(getText)).filter(row => row.type === type);
}

/** types.csv: the types that have their own <type>/mapping.csv (header: type). Optional, so a missing file is ignored. */
export async function loadTypeIndex(getText: FetchText = fetchText): Promise<string[]> {
  const csv = await optionalText(getText, `${HBS_BASE}/types.csv`);
  if (!csv) return [];
  const types = csv.split(/\r?\n/).map(line => cell(line)).filter(Boolean);
  return types[0] === 'type' ? types.slice(1) : types;
}

async function optionalText(getText: FetchText, url: string): Promise<string | undefined> {
  try {
    return await getText(url);
  } catch {
    return undefined;
  }
}

/** name column: "file.ts" (template file.ts.hbs, output file.ts) or "key|file.ts" (template key.hbs, output file.ts). */
export function templateName(row: MappingRow): string {
  const [template] = splitName(row.name);
  return template;
}

export function outputName(row: MappingRow): string {
  const [, output] = splitName(row.name);
  return output;
}

function splitName(name: string): [string, string] {
  const bar = name.indexOf('|');
  if (bar < 0) return [name, name];
  const template = name.slice(0, bar).trim();
  const output = name.slice(bar + 1).trim();
  if (!template || !output) throw new Error(`Invalid mapping name '${name}': use template|file.`);
  return [template, output];
}

export function mappingTypes(rows: MappingRow[]): string[] {
  return [...new Set(rows.map(row => row.type))];
}

export function mappingCommands(rows: MappingRow[]): string[] {
  return mappingTypes(rows).map(type => `hbs-${type}`);
}

function cell(value: string | boolean | number | null | undefined): string {
  if (value == null) return '';
  return String(value).trim().replace(/\u00a0/g, ' ');
}

function flag(value: string | boolean | number | null | undefined, field: string, row: number): boolean {
  if (value === true || cell(value) === 'true') return true;
  if (value === false || cell(value) === 'false') return false;
  throw new Error(`Invalid mapping row ${row}: ${field} must be true or false.`);
}
