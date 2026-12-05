import type { RequestBodyType } from 'dff-util';
import { basename, resolve } from 'node:path';

export type SharedLibData = RequestBodyType;

type SharedLibSpec = { baseDefault: string; portDefault: number };

// One entry per shared-lib type (templates and <type>/mapping.csv in sss-hbs).
// The project folder / repo / service name is <module>-<name>-<type> (ORG_CODE:main:ms -> org_code-main-ms).
const SPECS: Record<string, SharedLibSpec> = {
  'shared-lib-pg': { baseDefault: 'CORE', portDefault: 4000 },
  'shared-lib-web-spa': { baseDefault: 'ORG', portDefault: 5173 },
  'shared-lib-web-shell': { baseDefault: 'ORG', portDefault: 9000 },
  'shared-lib-web-mfe': { baseDefault: 'ORG', portDefault: 5187 },
};

const SHORTHAND_ERROR = 'Data must be tenant:module:name:type (or a JSON object), for example TENANT:ORG_CODE:main:ms -> org_code-main-ms.';

export function isSharedLibType(type: string): boolean {
  return type in SPECS;
}

/** "tenant:module:name:type" (module = org code such as ORG_CODE). The port is always the type default. Also a JSON object (tenant, name, base/module, type, port, libSpec). */
export function parseSharedLibData(raw: string): SharedLibData {
  const text = raw.trim();
  if (text.startsWith('{')) {
    const quoted = text.replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":');
    const parsed = tryJson(text) ?? tryJson(quoted);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(SHORTHAND_ERROR);
    return parsed as SharedLibData;
  }
  const parts = text.replace(/^"|"$/g, '').split(':');
  if (parts.length !== 4 || parts.some(part => !part)) throw new Error(SHORTHAND_ERROR);
  const [tenant, base, name, type] = parts as [string, string, string, string];
  return { tenant, base, name, type };
}

/** Validates name / base / port and adds the derived values the templates use. Same rules as the old .sh scripts. */
export function prepareSharedLibData(type: string, data: SharedLibData): SharedLibData {
  const spec = SPECS[type];
  if (!spec) return data;

  const name = text(data.name);
  if (!name) throw new Error(`Missing name. Example: hbs-${type} ${exampleFor(type)}`);
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
    throw new Error(`Name '${name}' must be lowercase (letters, digits, - . _), for example main-ms.`);
  }

  const base = (text(data.base) || text(data.module) || text(data.baseName) || spec.baseDefault).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(base)) {
    throw new Error(`Base name '${base}' must be letters, digits and _ (starting with a letter), for example ${spec.baseDefault}.`);
  }
  const baseLower = base.toLowerCase();

  const port = text(data.port) || String(spec.portDefault);
  if (!/^[0-9]{2,5}$/.test(port)) throw new Error(`Port '${port}' must be a number, for example ${spec.portDefault}.`);

  const kind = text(data.type).toLowerCase();
  if (!kind) throw new Error(`Missing type. Example: hbs-${type} ${exampleFor(type)}`);
  if (!/^[a-z0-9]+$/.test(kind)) throw new Error(`Type '${kind}' must be lowercase letters and digits, for example ms.`);
  const full = name.endsWith(`-${kind}`) ? name : `${name}-${kind}`;
  const app = full.startsWith(`${baseLower}-`) ? full : `${baseLower}-${full}`;

  // GitLab: runner tag + group = <tenant>-<module>; CD repo = <tenant>-<module>/<module>-cd (module = base name in lower case)
  const tenant = text(data.tenant).toLowerCase();
  if (tenant && !/^[a-z0-9][a-z0-9-]*$/.test(tenant)) {
    throw new Error(`Tenant '${tenant}' must be lowercase (letters, digits, -), for example tenant.`);
  }
  if (!tenant) throw new Error(`Missing tenant. Example: hbs-${type} ${exampleFor(type)}`);
  const group = tenant ? `${tenant}-${baseLower}` : baseLower;
  return {
    ...data,
    tenant,
    group,
    module: baseLower,
    cdProject: `${group}/${baseLower}-cd`,
    cdBranch: text(data.cdBranch) || 'main',
    cdPath: text(data.cdPath) || 'dev',
    cdFile: `${app}.deploy.yaml`,
    name: name.endsWith(`-${kind}`) ? name.slice(0, -kind.length - 1) : name,
    type: kind,
    base,
    baseLower,
    port,
    previewPort: String(Number(port) - 10),
    libSpec: text(data.libSpec) || 'latest',
    app,
  };
}

/**
 * Folder names that mean "the current directory already is this project": module-name, module-name-type,
 * tenant-module-name-type and tenant-module-name (lower case). Takes prepared data.
 */
export function sharedLibFolderNames(values: SharedLibData): string[] {
  const { tenant, baseLower, name, type } = values as Record<string, string>;
  return [`${baseLower}-${name}`, `${baseLower}-${name}-${type}`, `${tenant}-${baseLower}-${name}-${type}`, `${tenant}-${baseLower}-${name}`];
}

/** True when the files go straight into cwd (its folder name matches the project), false when ./<module>-<name>-<type> is created. */
export function sharedLibInPlace(values: SharedLibData, cwd: string): boolean {
  return sharedLibFolderNames(values).includes(basename(resolve(cwd)).toLowerCase());
}

/** The project folder: cwd itself when its name matches the project, else ./<module>-<name>-<type> ('' = cwd). */
export function sharedLibAppDir(type: string, data: SharedLibData, cwd = process.cwd()): string {
  const values = prepareSharedLibData(type, data);
  return sharedLibInPlace(values, cwd) ? '' : String(values.app);
}

function exampleFor(type: string): string {
  if (type === 'shared-lib-pg') return 'TENANT:ORG_CODE:main:ms';
  return `TENANT:ORG:web:${type.replace('shared-lib-web-', '')}`;
}

function text(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function tryJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}
