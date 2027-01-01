import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { generateHbs, type GenerateDeps } from '../hbs/generate';
import getProjects from './get-projects.sh' with { type: 'text' };
import setProject from './set-project.sh' with { type: 'text' };
import setProjectSb from './set-project-sb.sh' with { type: 'text' };
import getGroups from './get-groups.sh' with { type: 'text' };
import setGroupVar from './set-group-var.sh' with { type: 'text' };

// Shell scripts are bundled as text into dist/cli.js and run with bash.
// The GitLab token is read from the GITLAB_TOKEN environment variable.
export const gitlabScripts: Record<string, string> = {
  'gitlab-get-projects': getProjects,
  'gitlab-set-project': setProject,
  'gitlab-set-project-sb': setProjectSb,
  'gitlab-get-groups': getGroups,
  'gitlab-set-group-var': setGroupVar,
};

const pushesFolder = new Set(['gitlab-set-project', 'gitlab-set-project-sb']);

export async function runGitlab(command: string, args: string[], cwd = process.cwd(), deps: GenerateDeps = {}): Promise<number> {
  const script = gitlabScripts[command];
  if (!script) throw new Error(`Unknown command: ${command}`);
  if (pushesFolder.has(command)) await ensureGitignore(args, cwd, deps);
  const result = spawnSync('bash', ['-c', script, command, ...args], { stdio: 'inherit', env: process.env, cwd });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

// set-project pushes every file in the folder, so add the sss-hbs .gitignore (same as `hbs-gitignore`) when it is missing.
// Skipped when the script is about to stop anyway (no group id, no token, home folder or /).
export async function ensureGitignore(args: string[], cwd: string, deps: GenerateDeps = {}): Promise<boolean> {
  const dir = resolve(cwd);
  if (!args[0] || !process.env.GITLAB_TOKEN || dir === resolve(homedir()) || dir === '/') return false;
  if (existsSync(join(dir, '.gitignore'))) return false;
  console.log('No .gitignore found. Adding it from sss-hbs (hbs-gitignore)...');
  await generateHbs('gitignore', {}, dir, deps);
  return true;
}
