import type { RequestBodyType } from 'dff-util';

export type SharedLibData = RequestBodyType;

type SharedLibSpec = { baseDefault: string; portDefault: number; prefixed: boolean; typeDefault?: string };

// One entry per shared-lib type (templates and <type>/mapping.csv in sss-hbs).
const SPECS: Record<string, SharedLibSpec> = {
  // Bun + Elysia microservice: folder / repo / service name is <base-lower>-<name> (ORG_CODE + main-ms -> <org_code>-main-ms)
  'shared-lib-pg': { baseDefault: 'CORE', portDefault: 4000, prefixed: true, typeDefault: 'ms' },
  'shared-lib-web-spa': { baseDefault: 'ORG', portDefault: 5173, prefixed: false },
  'shared-lib-web-shell': { baseDefault: 'ORG', portDefault: 9000, prefixed: false },
  'shared-lib-web-mfe': { baseDefault: 'ORG', portDefault: 5187, prefixed: false },
};

const SHORTHAND_ERROR = 'Data must be tenant:module:name (or a JSON object), for example dtf:ORG_CODE:main:ms (tenant:module:name:type -> org_code-main-ms).';

export function isSharedLibType(type: string): boolean {
  return type in SPECS;
}

/** "tenant:module:name[:type]" (module = org code such as ORG_CODE; type is ms by default for shared-lib-pg). The port is always the type default. Also a JSON object (name, base/module, tenant, port, libSpec). */
export function parseSharedLibData(raw: string): SharedLibData {
  const text = raw.trim();
  if (text.startsWith('{')) {
    const quoted = text.replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":');
    const parsed = tryJson(text) ?? tryJson(quoted);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(SHORTHAND_ERROR);
    return parsed as SharedLibData;
  }
  const parts = text.replace(/^"|"$/g, '').split(':');
  if (parts.length < 3 || parts.length > 4 || parts.some(part => !part)) throw new Error(SHORTHAND_ERROR);
  const [tenant, base, name, type] = parts as [string, string, string, string | undefined];
  return type ? { tenant, base, name, type } : { tenant, base, name };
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

  const kind = text(data.type).toLowerCase() || spec.typeDefault || '';
  if (kind && !/^[a-z0-9]+$/.test(kind)) throw new Error(`Type '${kind}' must be lowercase letters and digits, for example ms.`);
  const full = kind && !name.endsWith(`-${kind}`) ? `${name}-${kind}` : name;
  const app = spec.prefixed && !full.startsWith(`${baseLower}-`) ? `${baseLower}-${full}` : full;

  // GitLab: runner tag + group = <tenant>-<module>; CD repo = <tenant>-<module>/<module>-cd (module = base name in lower case)
  const tenant = text(data.tenant).toLowerCase();
  if (tenant && !/^[a-z0-9][a-z0-9-]*$/.test(tenant)) {
    throw new Error(`Tenant '${tenant}' must be lowercase (letters, digits, -), for example dtf.`);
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
    name: kind && name.endsWith(`-${kind}`) ? name.slice(0, -kind.length - 1) : name,
    type: kind,
    base,
    baseLower,
    port,
    previewPort: String(Number(port) - 10),
    libSpec: text(data.libSpec) || 'latest',
    app,
  };
}

/** The project folder created in the current directory. */
export function sharedLibAppDir(type: string, data: SharedLibData): string {
  return String(prepareSharedLibData(type, data).app);
}

function exampleFor(type: string): string {
  return type === 'shared-lib-pg' ? 'dtf:ORG_CODE:main:ms' : 'dtf:ORG:web-shell';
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
