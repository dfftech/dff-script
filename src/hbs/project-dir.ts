import { readdir } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

export type ProjectParts = { tenant?: string; module: string; name: string; type?: string };

/** tenant / module / name / type of the data, lower case; undefined when module or name is missing (files then go into cwd). */
export function projectParts(data: Record<string, unknown>): ProjectParts | undefined {
  const value = (key: string) => (data[key] == null ? '' : String(data[key]).trim().toLowerCase());
  const module = value('module') || value('base');
  const name = value('name');
  if (!module || !name) return;
  const type = value('type');
  const tenant = value('tenant');
  return { module, name, ...(type ? { type } : {}), ...(tenant ? { tenant } : {}) };
}

/** The folder created when no project folder exists yet: <module>-<name>-<type> (or <module>-<name> without a type). */
export function newProjectFolder(parts: ProjectParts): string {
  const { module, name, type } = parts;
  const base = name.startsWith(`${module}-`) ? name : `${module}-${name}`;
  return type && !base.endsWith(`-${type}`) ? `${base}-${type}` : base;
}

/** Folder names that are this project: module-name, module-name-type, tenant-module-name-type, tenant-module-name. */
export function projectFolderNames(parts: ProjectParts): string[] {
  const { tenant, module, name, type } = parts;
  const names = [`${module}-${name}`];
  if (type) names.push(`${module}-${name}-${type}`);
  if (tenant && type) names.push(`${tenant}-${module}-${name}-${type}`);
  if (tenant) names.push(`${tenant}-${module}-${name}`);
  names.push(newProjectFolder(parts));
  return [...new Set(names)];
}

/**
 * Where the files go, relative to cwd:
 *  - ''        cwd itself is the project (its name is one of the project folder names);
 *  - <folder>  cwd already contains a project folder (any of the names, case ignored) -> use it;
 *  - <module>-<name>-<type>  otherwise (created when the files are written).
 * Data without module and name always gives ''.
 */
export async function resolveProjectDir(cwd: string, data: Record<string, unknown>): Promise<string> {
  const parts = projectParts(data);
  if (!parts) return '';
  const names = projectFolderNames(parts);
  const root = resolve(cwd);
  if (names.includes(basename(root).toLowerCase())) return '';
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const folders = new Map(entries.filter(entry => entry.isDirectory()).map(entry => [entry.name.toLowerCase(), entry.name]));
  for (const name of names) {
    const found = folders.get(name);
    if (found) return found;
  }
  return newProjectFolder(parts);
}
