#!/usr/bin/env bun
import { toPascalCase } from 'dff-util';
import { generateHbs, hbsTypeFromCommand, parseData, type GenerateDeps } from './hbs/generate';
import { fetchText, loadMapping, loadTypeIndex, mappingCommands } from './hbs/mapping';
import { dumpIdFromCommand, dumpPath, loadDump, type DumpDeps } from './hbs/dump';
import { installProject } from './hbs/install';
import { isSharedLibType, parseSharedLibData } from './hbs/shared-lib';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { createPostgresDB } from './pg/pg-db-create';
import { gitlabScripts, runGitlab } from './gitlab/gitlab';

const usage = `Usage: bunx dff-script <list|hbs-<type>|dump-<id>> [data] [--install]
Generate files from sss-hbs mapping.

Project folder (every hbs type whose data has module and name):
  - the current folder is used when its name is <module>-<name>, <module>-<name>-<type>,
    <tenant>-<module>-<name>-<type> or <tenant>-<module>-<name>;
  - else a sub-folder of the current folder with one of those names is used;
  - else ./<module>-<name>-<type> is created. Data without module and name writes into the current folder.

Example:
  bunx dff-script hbs-cd-ms '{"tenant":"TENANT","module":"astropeace","name":"auth","type":"ms"}'
  bunx dff-script hbs-cd-ms TENANT:astropeace:auth:ms
  bunx dff-script hbs-web-module user

Dump (copies the folder or file listed in sss-hbs dump.csv into the same path here; existing files are kept):
  bunx dff-script dump-migrations   -> ./assets/migrations
  bunx dff-script dump-env          -> ./assets/docs/rest/.env
Projects (data: tenant:module:name:type or JSON; port is the default for each type; --install runs the package install and git init):
  bunx dff-script hbs-shared-lib-pg TENANT:ORG_CODE:main:ms --install   -> ./org_code-main-ms
  bunx dff-script hbs-shared-lib-web-shell TENANT:ORG:web:shell         -> ./org-web-shell
  bunx dff-script hbs-shared-lib-web-mfe TENANT:ORG:orders:mfe          -> ./org-orders-mfe
  bunx dff-script hbs-shared-lib-web-spa TENANT:ADMIN:web:spa           -> ./admin-web-spa

GitLab (token from GITLAB_TOKEN env):
  bunx dff-script gitlab-get-projects <group_id> [local_path]   (default: current folder)
  bunx dff-script gitlab-set-project <group_id> [project_path]      (dev/qat/stg/prd branches; default: current folder name)
  bunx dff-script gitlab-set-project-sb <group_id> [project_path]   (single main branch; default: current folder name)
  bunx dff-script gitlab-get-groups                                 (list groups of the token as <group_id>:<group name>)
  bunx dff-script gitlab-set-group-var <group_id> [key:token]      (group CI/CD variable, masked + protected + not expanded; default GITLAB_PUSH_TOKEN:$GITLAB_TOKEN)
  set-project commands add .gitignore from sss-hbs when missing (same as hbs-gitignore).`;

export async function run(args = process.argv.slice(2), deps: GenerateDeps & DumpDeps = {}) {
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]!))) {
    console.log(usage);
    return;
  }
  
  if (args[0]! in gitlabScripts) {
    try {
      process.exitCode = await runGitlab(args[0]!, args.slice(1));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    return;
  }

  // Handle pg-db-create command
  if (args[0] === 'pg-db-create') {
    if (args.length !== 4) {
      console.error('Usage: bunx dff-script pg-db-create <host:port:db> <user:pass> <su:supass>');
      process.exitCode = 1;
      return;
    }
    
    // Parse arguments
    const [hostPortDb, userPass, suSupass] = args.slice(1);
    
    const [host, port, db] = hostPortDb.split(':');
    const [user, pass] = userPass.split(':');
    const [su, suPass] = suSupass.split(':');
    
    if (!host || !port || !db || !user || !pass || !su || !suPass) {
      console.error('Error: All parameters must be in format host:port:db, user:pass, su:supass');
      process.exitCode = 1;
      return;
    }
    
    // Create PostgreSQL database and user using the dedicated function
    try {
      await createPostgresDB(host, port, db, user, pass, su, suPass);
    } catch (error) {
      console.error(`\nFailed to set up the database.\n${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
    return;
  }
  
  const install = args.includes('--install');
  const words = args.filter(arg => arg !== '--install');
  try {
    const getText = deps.fetchText ?? fetchText;
    if (words[0] === 'list' && words.length === 1) {
      const indexed = (await loadTypeIndex(getText)).map(type => `hbs-${type}`);
      const commands = [...new Set([...mappingCommands(await loadMapping(getText)), ...indexed])];
      console.log('Available commands:');
      for (const command of commands) console.log(`  ${command}`);
      console.log('\nRun: bunx dff-script hbs-<type> [data]');
      const dumps = await loadDump(getText).catch(() => []);
      if (dumps.length) {
        console.log('\nDump commands:');
        for (const item of dumps) console.log(`  dump-${item.id}  (${item.path})`);
      }
      console.log('\nOther commands:');
      for (const command of ['pg-db-create', ...Object.keys(gitlabScripts)]) console.log(`  ${command}`);
      return;
    }
    const dumpId = dumpIdFromCommand(words[0] ?? '');
    if (dumpId) {
      if (words.length > 1) {
        console.error(usage);
        process.exitCode = 1;
        return;
      }
      const { created, skipped } = await dumpPath(dumpId, process.cwd(), deps);
      console.log(`DFF Dump ${dumpId}`);
      if (created.length) console.log(created.map(file => `Created ${file}`).join('\n'));
      if (skipped.length) console.log(skipped.map(file => `Skipped ${file} (already exists)`).join('\n'));
      return;
    }
    const type = hbsTypeFromCommand(words[0] ?? '');
    if (!type || words.length > 2 || (install && !isSharedLibType(type))) {
      console.error(usage);
      process.exitCode = 1;
      return;
    }
    const raw = words[1];
    const data = raw ? (isSharedLibType(type) ? parseSharedLibData(raw) : parseData(raw)) : {};
    const { created, skipped, dir } = await generateHbs(type, data, process.cwd(), deps);
    console.log(`DFF ${toPascalCase(type)}`);
    console.log(`Folder ${dir ? `./${dir}` : '. (current folder)'}`);
    if (created.length) console.log(created.map(file => `Created ${file}`).join('\n'));
    if (skipped.length) console.log(skipped.map(file => `Skipped ${file} (already exists)`).join('\n'));
    if (!created.length && !skipped.length) console.log('No files mapped for this type.');
    if (install) {
      const projectDir = join(process.cwd(), dir);
      await installProject(type, projectDir, String(data.libSpec ?? 'latest'));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (import.meta.main) await run();
