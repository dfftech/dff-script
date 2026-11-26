import type { RequestBodyType } from 'dff-util';

export type SharedLibData = RequestBodyType;

type SharedLibSpec = { baseDefault: string; portDefault: number; prefixed: boolean };

// One entry per shared-lib type (templates and <type>/mapping.csv in sss-hbs).
const SPECS: Record<string, SharedLibSpec> = {
  // Bun + Elysia microservice: folder / repo / service name is <base-lower>-<name> (ORG_CODE + main-ms -> <org_code>-main-ms)
  'shared-lib-pg': { baseDefault: 'CORE', portDefault: 4000, prefixed: true },
  'shared-lib-web-spa': { baseDefault: 'ORG', portDefault: 5173, prefixed: false },
  'shared-lib-web-shell': { baseDefault: 'ORG', portDefault: 9000, prefixed: false },
  'shared-lib-web-mfe': { baseDefault: 'ORG', portDefault: 5187, prefixed: false },
};

const SHORTHAND_ERROR = 'Data must be a JSON object or name[:BASE[:port]], for example main-ms:ORG_CODE:4000.';

export function isSharedLibType(type: string): boolean {
  return type in SPECS;
}

/** "name", "name:BASE" or "name:BASE:port" (also as a JSON object with name, base, port, libSpec). */
export function parseSharedLibData(raw: string): SharedLibData {
  const text = raw.trim();
  if (text.startsWith('{')) {
    const quoted = text.replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":');
    const parsed = tryJson(text) ?? tryJson(quoted);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(SHORTHAND_ERROR);
    return parsed as SharedLibData;
  }
  const parts = text.replace(/^"|"$/g, '').split(':');
  if (parts.length > 3 || parts.some(part => !part)) throw new Error(SHORTHAND_ERROR);
  const keys = ['name', 'base', 'port'] as const;
  return Object.fromEntries(parts.map((part, index) => [keys[index], part])) as SharedLibData;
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

  const base = (text(data.base) || text(data.baseName) || spec.baseDefault).toUpperCase();
  if (!/^[A-Z][A-Z0-9]*$/.test(base)) {
    throw new Error(`Base name '${base}' must be letters and digits (starting with a letter), for example ${spec.baseDefault}.`);
  }
  const baseLower = base.toLowerCase();

  const port = text(data.port) || String(spec.portDefault);
  if (!/^[0-9]{2,5}$/.test(port)) throw new Error(`Port '${port}' must be a number, for example ${spec.portDefault}.`);

  const app = spec.prefixed && !name.startsWith(`${baseLower}-`) ? `${baseLower}-${name}` : name;
  return {
    ...data,
    name,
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
  return type === 'shared-lib-pg' ? 'main-ms:ORG_CODE:4000' : 'web-shell:ORG_CODE';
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
