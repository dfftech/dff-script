import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/cli';
import { generateHbs, type HbsData } from '../src/hbs/generate';
import { installProject, missingPackages } from '../src/hbs/install';
import { loadMapping, loadTypeIndex, loadTypeMapping, outputName, parseMapping, templateName } from '../src/hbs/mapping';
import { parseSharedLibData, prepareSharedLibData, sharedLibAppDir } from '../src/hbs/shared-lib';
import { resolveProjectDir } from '../src/hbs/project-dir';

const dirs: string[] = [];
async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'dff-shared-lib-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

// A tiny stand-in for the hosted Handlebars service: {{{name}}} and {{name}}.
function render(template: string, values: HbsData) {
  return template.replace(/\{\{\{?(\w+)\}?\}\}/g, (_, key) => String(values[key] ?? ''));
}

const mappingCsv = `type,path,name,prefix,overwrite,hbs
gitignore,.,.gitignore,,true,false
`;
// the type's own file: <type>/mapping.csv
const typeCsv = `type,path,name,prefix,overwrite,hbs
shared-lib-pg,{{app}},package.json,,false,true
shared-lib-pg,{{app}},.gitignore,,false,false
shared-lib-pg,{{app}}/src/a,a.src.dup.ts|dup.ts,,false,false
shared-lib-pg,{{app}}/src/b,b.src.dup.ts|dup.ts,,false,false
`;

async function fetchText(url: string) {
  if (url.endsWith('/hbs.csv')) return 'type\nshared-lib-pg\nops\n';
  if (url.endsWith('/shared-lib-pg/mapping.csv')) return typeCsv;
  if (url.endsWith('/mapping.csv')) return mappingCsv;
  if (url.endsWith('/shared-lib-pg/package.json.hbs')) return '{"name":"{{{app}}}","port":{{{port}}},"lib":"{{{libSpec}}}"}\n';
  if (url.endsWith('/shared-lib-pg/.gitignore.hbs')) return 'node_modules/\n{{ keep }}\n';
  if (url.endsWith('/shared-lib-pg/a.src.dup.ts.hbs')) return 'export const a = 1;\n';
  if (url.endsWith('/shared-lib-pg/b.src.dup.ts.hbs')) return 'export const b = 2;\n';
  throw new Error(`unexpected fetch ${url}`);
}
const deps = { fetchText, render };

test('prepareSharedLibData names every project <module>-<name>-<type>', async () => {
  const pg = prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'main', base: 'acme', type: 'ms' });
  expect(pg).toMatchObject({ app: 'acme-main-ms', base: 'ACME', baseLower: 'acme', port: '4000', libSpec: 'latest' });
  expect(prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'acme-main-ms', base: 'ACME', type: 'ms' }).app).toBe('acme-main-ms');
  expect(await sharedLibAppDir('shared-lib-pg', { tenant: 'dtf', name: 'main-ms', base: 'ACME', type: 'ms' }, await temp())).toBe('acme-main-ms');
  expect(prepareSharedLibData('shared-lib-web-mfe', { tenant: 'dtf', name: 'orders', type: 'mfe' })).toMatchObject({
    app: 'org-orders-mfe', base: 'ORG', port: '5187', previewPort: '5177',
  });
  expect(prepareSharedLibData('shared-lib-web-shell', { tenant: 'dtf', name: 'web', type: 'shell' }).port).toBe('9000');
  expect(prepareSharedLibData('shared-lib-web-spa', { tenant: 'dtf', name: 'web', type: 'spa' }).port).toBe('5173');
  expect(prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'x', type: 'ms', port: 5010 }).port).toBe('5010');
  expect(() => prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'x' })).toThrow('Missing type');
});

test('the current folder is the project when its name is module-name[-type] or tenant-module-name[-type]', async () => {
  const values = prepareSharedLibData('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms'));
  for (const folder of ['acme-main', 'acme-main-ms', 'dtf-acme-main-ms', 'dtf-acme-main', 'ACME-Main-MS']) {
    const dir = join(await temp(), folder);
    await mkdir(dir);
    const result = await generateHbs('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms'), dir, deps);
    expect(result.created.sort()).toEqual(['.gitignore', 'package.json', 'src/a/dup.ts', 'src/b/dup.ts']);
    expect(await readFile(join(dir, 'package.json'), 'utf8')).toBe('{"name":"acme-main-ms","port":4000,"lib":"latest"}\n');
    expect(result.dir).toBe('');
    expect(await sharedLibAppDir('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms'), dir)).toBe('');
  }
  for (const folder of ['main', 'main-ms', 'acme', 'dtf-acme', 'other-main-ms']) {
    const dir = join(await temp(), folder);
    await mkdir(dir);
    expect(await resolveProjectDir(dir, values)).toBe('acme-main-ms');
  }
});

test('shared-lib uses an existing project sub-folder of the current folder', async () => {
  const dir = await temp();
  await mkdir(join(dir, 'dtf-acme-main'));
  const result = await generateHbs('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms'), dir, deps);
  expect(result.dir).toBe('dtf-acme-main');
  expect(result.created.sort()).toEqual([
    'dtf-acme-main/.gitignore', 'dtf-acme-main/package.json', 'dtf-acme-main/src/a/dup.ts', 'dtf-acme-main/src/b/dup.ts',
  ]);
  expect(await readdir(dir)).toEqual(['dtf-acme-main']);
});

test('prepareSharedLibData derives the GitLab values (runner tag, CD project, CD file) from tenant, base and name', () => {
  const withTenant = prepareSharedLibData('shared-lib-pg', { name: 'main-ms', base: 'ACME', tenant: 'DTF', type: 'ms' });
  expect(withTenant).toMatchObject({
    tenant: 'dtf', group: 'dtf-acme', cdProject: 'dtf-acme/acme-cd', cdFile: 'acme-main-ms.deploy.yaml', cdBranch: 'main', cdPath: 'dev',
  });
  const noTenant = prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'main-ms', base: 'ACME', type: 'ms', cdBranch: 'dev', cdPath: 'prod' });
  expect(noTenant).toMatchObject({ group: 'dtf-acme', module: 'acme', cdBranch: 'dev', cdPath: 'prod' });
  expect(() => prepareSharedLibData('shared-lib-pg', { name: 'main-ms', base: 'ACME', type: 'ms' })).toThrow('Missing tenant');
  expect(() => prepareSharedLibData('shared-lib-pg', { name: 'x', tenant: 'Bad Tenant', type: 'ms' })).toThrow('must be lowercase');
});

test('prepareSharedLibData rejects bad values with the messages of the old scripts', () => {
  expect(() => prepareSharedLibData('shared-lib-pg', {})).toThrow('Missing name');
  expect(() => prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'Main_MS' })).toThrow('must be lowercase');
  expect(() => prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'x', base: '1ABC', type: 'ms' })).toThrow('must be letters, digits and _');
  expect(() => prepareSharedLibData('shared-lib-pg', { tenant: 'dtf', name: 'x', port: 'abc', type: 'ms' })).toThrow('must be a number');
});

test('parseSharedLibData reads tenant:module:name:type and JSON', () => {
  expect(parseSharedLibData('dtf:ACME:main:ms')).toEqual({ tenant: 'dtf', base: 'ACME', name: 'main', type: 'ms' });
  expect(prepareSharedLibData('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms')).app).toBe('acme-main-ms');
  expect(prepareSharedLibData('shared-lib-pg', parseSharedLibData('dtf:ACME:main:api')).app).toBe('acme-main-api');
  expect(prepareSharedLibData('shared-lib-web-shell', parseSharedLibData('dtf:ORG:web:shell')).app).toBe('org-web-shell');
  expect(() => parseSharedLibData('dtf:ACME:main')).toThrow('Data must be');
  expect(parseSharedLibData('{"name":"a","base":"B"}')).toEqual({ name: 'a', base: 'B' });
  expect(parseSharedLibData('{name:"a", port:5000}')).toEqual({ name: 'a', port: 5000 });
  expect(() => parseSharedLibData('main-ms')).toThrow('Data must be');
  expect(() => parseSharedLibData('ACME:main-ms')).toThrow('Data must be');
  expect(() => parseSharedLibData('a:b:c:d:e')).toThrow('Data must be');
  expect(() => parseSharedLibData('a::c')).toThrow('Data must be');
});

test('mapping names accept template|file for duplicate file names', () => {
  const rows = parseMapping(typeCsv);
  expect(rows.map(templateName)).toEqual(['package.json', '.gitignore', 'a.src.dup.ts', 'b.src.dup.ts']);
  expect(rows.map(outputName)).toEqual(['package.json', '.gitignore', 'dup.ts', 'dup.ts']);
  expect(() => outputName({ ...rows[0]!, name: 'x|' })).toThrow('Invalid mapping name');
});

test('a type reads its own <type>/mapping.csv first and falls back to mapping.csv', async () => {
  expect((await loadMapping(fetchText)).map(row => row.type)).toEqual(['gitignore']);
  const rows = await loadTypeMapping('shared-lib-pg', fetchText);
  expect(rows.map(row => row.type)).toEqual(['shared-lib-pg', 'shared-lib-pg', 'shared-lib-pg', 'shared-lib-pg']);
  expect(await loadTypeMapping('gitignore', fetchText)).toHaveLength(1);
  expect(await loadTypeMapping('unknown-type', fetchText)).toEqual([]);
});

test('the top-level mapping.csv is optional', async () => {
  const withoutMain = async (url: string) => {
    if (url.endsWith('/mapping.csv') && !url.includes('/shared-lib-pg/')) throw new Error('404 Not Found');
    return fetchText(url);
  };
  expect(await loadMapping(withoutMain)).toEqual([]);
  expect(await loadTypeMapping('shared-lib-pg', withoutMain)).toHaveLength(4);
  const dir = await temp();
  const result = await generateHbs('shared-lib-pg', { tenant: 'dtf', name: 'main-ms', base: 'ACME', type: 'ms' }, dir, { fetchText: withoutMain, render });
  expect(result.created).toHaveLength(4);
  const lines: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  try {
    await run(['list'], { fetchText: withoutMain });
  } finally {
    console.log = log;
  }
  expect(lines.join('\n')).toContain('hbs-shared-lib-pg');
});

test('hbs.csv lists the types that have their own mapping file', async () => {
  expect(await loadTypeIndex(fetchText)).toEqual(['shared-lib-pg', 'ops']);
  expect(await loadTypeIndex(async () => { throw new Error('404'); })).toEqual([]);
});

test('list shows the types of hbs.csv next to the mapping.csv types', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  try {
    await run(['list'], { fetchText });
  } finally {
    console.log = log;
  }
  const text = lines.join('\n');
  for (const command of ['hbs-gitignore', 'hbs-shared-lib-pg', 'hbs-ops']) expect(text).toContain(command);
});

test('hbs-shared-lib-pg creates ./<base>-<name>/..., renders and keeps duplicate names apart', async () => {
  const dir = await temp();
  const result = await generateHbs('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms'), dir, deps);
  expect(result.created.sort()).toEqual([
    'acme-main-ms/.gitignore',
    'acme-main-ms/package.json',
    'acme-main-ms/src/a/dup.ts',
    'acme-main-ms/src/b/dup.ts',
  ]);
  expect(await readFile(join(dir, 'acme-main-ms/package.json'), 'utf8')).toBe('{"name":"acme-main-ms","port":4000,"lib":"latest"}\n');
  // hbs=false files are copied as they are, even with {{ in them
  expect(await readFile(join(dir, 'acme-main-ms/.gitignore'), 'utf8')).toBe('node_modules/\n{{ keep }}\n');
  expect(await readFile(join(dir, 'acme-main-ms/src/a/dup.ts'), 'utf8')).toBe('export const a = 1;\n');
  expect(await readFile(join(dir, 'acme-main-ms/src/b/dup.ts'), 'utf8')).toBe('export const b = 2;\n');
});

test('a second run keeps existing files (overwrite=false) and an invalid name writes nothing', async () => {
  const dir = await temp();
  await mkdir(join(dir, 'acme-main-ms'));
  await writeFile(join(dir, 'acme-main-ms/package.json'), 'mine');
  const result = await generateHbs('shared-lib-pg', { tenant: 'dtf', name: 'main-ms', base: 'ACME', type: 'ms' }, dir, deps);
  expect(result.skipped).toEqual(['acme-main-ms/package.json']);
  expect(await readFile(join(dir, 'acme-main-ms/package.json'), 'utf8')).toBe('mine');
  const other = await temp();
  await expect(generateHbs('shared-lib-pg', { tenant: 'dtf', name: 'Bad Name' }, other, deps)).rejects.toThrow('must be lowercase');
  expect(await readdir(other)).toEqual([]);
});

test('missingPackages keeps versions that package.json already lists', () => {
  expect(missingPackages(['a@^1', '@s/b@^2', 'c@>=3'], { a: '^0', '@s/b': '^9' })).toEqual(['c@>=3']);
});

test('installProject adds only missing packages, installs, and starts git once', async () => {
  const dir = await temp();
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    dependencies: { 'shared-lib-pg': 'latest', elysia: '^2.0.0-rc.3' },
    devDependencies: { typescript: '^5.9.3' },
  }));
  const calls: string[][] = [];
  const runner = async (command: string[]) => { calls.push(command); return 0; };
  await installProject('shared-lib-pg', dir, 'latest', runner);
  expect(calls[0]).toEqual(['bun', 'add', 'dff-util@>=1.5.0', 'drizzle-orm@^0.45.4', 'kafkajs@^2.2.4', 'pg@^8.23.0', 'typebox@>=1.3.35']);
  expect(calls[1]).toEqual(['bun', 'add', '-d', '@types/bun@^1.4.4', '@types/pg@^8.23.1']);
  expect(calls[2]).toEqual(['bun', 'install']);
  expect(calls.slice(3).map(call => call.slice(0, 2))).toEqual([['git', 'init'], ['git', 'add'], ['git', 'commit']]);

  await mkdir(join(dir, '.git'));
  await writeFile(join(dir, '.git/HEAD'), 'ref: refs/heads/main\n');
  const again: string[][] = [];
  await installProject('shared-lib-web-spa', dir, 'latest', async command => { again.push(command); return 0; });
  expect(again[0]![0]).toBe('npm');
  expect(again.some(call => call[0] === 'git')).toBe(false);
  await expect(installProject('gitignore', dir, 'latest', runner)).rejects.toThrow('only for shared-lib types');
  await expect(installProject('shared-lib-pg', dir, 'latest', async () => 1)).rejects.toThrow('failed (exit 1)');
});

test('CLI: --install is refused for types that are not shared-lib projects', async () => {
  const dir = await temp();
  const cwd = process.cwd();
  process.chdir(dir);
  const errors: string[] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.map(String).join(' ')); };
  process.exitCode = 0;
  try {
    await run(['hbs-gitignore', '--install'], { fetchText, render });
  } finally {
    console.error = error;
    process.chdir(cwd);
  }
  expect(process.exitCode).toBe(1);
  process.exitCode = 0;
  expect(errors.join('\n')).toContain('Usage');
  expect(existsSync(join(dir, '.gitignore'))).toBe(false);
});

// ---- Real templates (sss-hbs) rendered with the real Handlebars: SSS_HBS_DIR=/path/to/sss-hbs bun test
const sssDir = process.env.SSS_HBS_DIR;
const real = sssDir && existsSync(join(sssDir, 'shared-lib-pg', 'mapping.csv')) ? test : test.skip;

real('every shared-lib template renders cleanly with Handlebars', async () => {
  const Handlebars = (await import('handlebars')).default;
  const realFetch = async (url: string) => {
    const path = url.replace(/^https:\/\/raw\.githubusercontent\.com\/dfftech\/sss-hbs\/main\//, '');
    return readFile(join(sssDir!, path), 'utf8');
  };
  const hbs = (template: string, values: HbsData) => Handlebars.compile(template)(values);
  const types: Array<[string, string, string]> = [
    ['shared-lib-pg', 'dtf:ACME:main:ms', 'acme-main-ms'],
    ['shared-lib-web-spa', 'dtf:ADMIN:web:spa', 'admin-web-spa'],
    ['shared-lib-web-shell', 'dtf:ORG:web:shell', 'org-web-shell'],
    ['shared-lib-web-mfe', 'dtf:ORG:orders:mfe', 'org-orders-mfe'],
  ];
  for (const [type, input, folder] of types) {
    const dir = await temp();
    const { created } = await generateHbs(type, parseSharedLibData(input), dir, { fetchText: realFetch, render: hbs });
    expect(created.length).toBeGreaterThan(10);
    for (const file of created) {
      const text = await readFile(join(dir, file), 'utf8');
      if (!file.endsWith('/Dockerfile')) expect(text).not.toContain('%%'); // the Dockerfile's shell code uses %%
      expect(text).not.toContain('{{{app}}}');
      expect(file.startsWith(`${folder}/`)).toBe(true);
    }
    const pkg = JSON.parse(await readFile(join(dir, folder, 'package.json'), 'utf8'));
    expect(pkg.name).toBe(folder);
  }
});

real('every other type of hbs.csv renders (cd-*, ops, encore-ops, gitignore)', async () => {
  const Handlebars = (await import('handlebars')).default;
  // stand-ins for the helpers of the hosted Handlebars service
  const words = (value: unknown) => String(value ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
  Handlebars.registerHelper('to_kebab_case', (value: unknown) => words(value).join('-').toLowerCase());
  Handlebars.registerHelper('to_screaming_snake_case', (value: unknown) => words(value).join('_').toUpperCase());
  const realFetch = async (url: string) => {
    const path = url.replace(/^https:\/\/raw\.githubusercontent\.com\/dfftech\/sss-hbs\/main\//, '');
    return readFile(join(sssDir!, path), 'utf8');
  };
  const hbs = (template: string, values: HbsData) => Handlebars.compile(template)(values);
  const index = await loadTypeIndex(realFetch);
  expect(index).toContain('ops');
  const data = {
    tenant: 'dff', module: 'astropeace', name: 'auth', type: 'ms', token: 'tok', url: 'auth.example.com',
    addon: { ns: 'dev', port: 3000, url: 'api.example.com', branch: 'dev', db: 'postgres://x', data: 'abc', user: 'u', pass: 'p', token: 't' },
  };
  for (const type of index.filter(name => !name.startsWith('shared-lib-'))) {
    const dir = await temp();
    const rows = await loadTypeMapping(type, realFetch);
    const { created } = await generateHbs(type, data, dir, { fetchText: realFetch, render: hbs });
    expect(created.length).toBe(rows.length);
  }
  const dir = await temp();
  const { created } = await generateHbs('ops', data, dir, { fetchText: realFetch, render: hbs });
  expect(created).toContain('astropeace-auth-ms/ops/kube/astropeace-auth-ms.deploy.yaml');
  expect(created).toContain('astropeace-auth-ms/Jenkinsfile');
  expect(await readFile(join(dir, 'astropeace-auth-ms/ops/kube/astropeace-auth-ms.deploy.yaml'), 'utf8')).toContain('astropeace-auth-ms-deploy');
});

real('shared-lib-pg writes .gitlab-ci.yml with a dynamic runner tag, CD project and CD file', async () => {
  const Handlebars = (await import('handlebars')).default;
  const realFetch = async (url: string) => {
    const path = url.replace(/^https:\/\/raw\.githubusercontent\.com\/dfftech\/sss-hbs\/main\//, '');
    return readFile(join(sssDir!, path), 'utf8');
  };
  const hbs = (template: string, values: HbsData) => Handlebars.compile(template)(values);
  const dir = await temp();
  await generateHbs('shared-lib-pg', parseSharedLibData('dtf:ACME:main:ms'), dir, { fetchText: realFetch, render: hbs });
  const ci = await readFile(join(dir, 'acme-main-ms/.gitlab-ci.yml'), 'utf8');
  expect(ci).toContain('tags:\n    - dtf-acme\n');
  expect(ci).toContain('CD_PROJECT_ID: "dtf-acme/acme-cd"');
  expect(ci).toContain('CD_BRANCH: "main"');
  expect(ci).toMatch(/CD_PATH: "[a-z]+"/);
  expect(ci).toContain('CD_FILE_NAME: "acme-main-ms.deploy.yaml"');
  expect(ci).toContain('--dockerfile "${CI_PROJECT_DIR}/Dockerfile"');
  expect(ci).not.toContain('{{');
});
test('dump-<id> copies a folder with sub-folders, creates it when missing and keeps existing files', async () => {
  const dir = await temp();
  const tree = JSON.stringify({ tree: [
    { path: 'assets/migrations/a.sql', type: 'blob' },
    { path: 'assets/migrations/pg/b.sql', type: 'blob' },
    { path: 'assets/migrations/.DS_Store', type: 'blob' },
    { path: 'assets/docs/rest/.env', type: 'blob' },
  ] });
  const dumpDeps = {
    fetchText: async (url: string) => (url.endsWith('/dump.csv') ? 'id,path\nmigrations,assets/migrations\nenv,assets/docs/rest/.env\n' : tree),
    fetchBytes: async (url: string) => new TextEncoder().encode(`from ${url.split('/main/')[1]}`),
  };
  const { dumpPath } = await import('../src/hbs/dump');
  await mkdir(join(dir, 'assets/migrations'), { recursive: true });
  await writeFile(join(dir, 'assets/migrations/a.sql'), 'mine');
  const first = await dumpPath('migrations', dir, dumpDeps);
  expect(first).toEqual({ created: ['assets/migrations/pg/b.sql'], skipped: ['assets/migrations/a.sql'] });
  expect(await readFile(join(dir, 'assets/migrations/a.sql'), 'utf8')).toBe('mine');
  expect(existsSync(join(dir, 'assets/migrations/.DS_Store'))).toBe(false);
  const file = await dumpPath('env', dir, dumpDeps);
  expect(file.created).toEqual(['assets/docs/rest/.env']);
  await expect(dumpPath('nope', dir, dumpDeps)).rejects.toThrow('Unknown dump id');
});
test('explainPsqlError turns psql errors into readable messages', async () => {
  const { explainPsqlError } = await import('../src/pg/pg-db-create');
  const ctx = { host: 'h', port: '5555', db: 'd', user: 'u', su: 'admin' };
  expect(explainPsqlError('psql: error: connection to server at "h", port 5555 failed: Connection refused', ctx)).toContain('Cannot connect to PostgreSQL at h:5555');
  expect(explainPsqlError('psql: error: FATAL:  password authentication failed for user "admin"', ctx)).toContain('wrong password');
  expect(explainPsqlError('ERROR:  permission denied to create role', ctx)).toContain('CREATEROLE');
  expect(explainPsqlError('psql: error: could not translate host name "h" to address', ctx)).toContain("Host 'h' was not found");
});
