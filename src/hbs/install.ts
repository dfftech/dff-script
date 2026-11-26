import { join } from 'node:path';
import { isSharedLibType } from './shared-lib';

export type Runner = (command: string[], cwd: string) => Promise<number>;

type InstallPlan = { manager: 'bun' | 'npm'; dependencies: string[]; devDependencies: string[] };

const WEB_DEV = [
  '@tailwindcss/vite@^4.3.4', '@types/node@^22.20.5', '@types/react@^19.3.0', '@types/react-dom@^19.3.0',
  '@vitejs/plugin-react@^6.2.1', 'daisyui@^5.8.1', 'tailwindcss@^4.3.4', 'typescript@^5.9.3', 'vite@^8.3.6',
];

// Same package lists as the old shared-lib-pg.sh / shared-lib-web.sh scripts.
function planFor(type: string, libSpec: string): InstallPlan {
  if (type === 'shared-lib-pg') {
    return {
      manager: 'bun',
      dependencies: [
        `shared-lib-pg@${libSpec}`, 'dff-util@>=1.5.0', 'drizzle-orm@^0.45.4', 'elysia@^2.0.0-rc.3', 'kafkajs@^2.2.4',
        'pg@^8.23.0', 'typebox@>=1.3.35',
      ],
      devDependencies: ['@types/bun@^1.4.4', '@types/pg@^8.23.1', 'typescript@^5.9.3'],
    };
  }
  const common = [
    'shared-lib-web@latest', '@preact/signals-react@^3.12.0', 'dff-util@^1.4.5', 'lucide-react@^1.69.0',
    'react@^19.3.1', 'react-dom@^19.3.1', 'react-hook-form@^7.91.0',
  ];
  const table = ['@tanstack/react-table@^8.21.3', '@tanstack/react-virtual@^3.14.26'];
  if (type === 'shared-lib-web-spa') {
    return { manager: 'npm', dependencies: [...common, ...table, '@uiw/react-md-editor@^4.2.3'], devDependencies: WEB_DEV };
  }
  if (type === 'shared-lib-web-shell') {
    return { manager: 'npm', dependencies: [...common, ...table, 'single-spa@^6.0.3'], devDependencies: WEB_DEV };
  }
  return { manager: 'npm', dependencies: [...common, ...table, 'single-spa@^6.0.3', 'single-spa-react@^6.0.2'], devDependencies: WEB_DEV };
}

export async function spawnRunner(command: string[], cwd: string): Promise<number> {
  const child = Bun.spawn(command, { cwd, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' });
  return child.exited;
}

/** Packages of the plan that package.json does not list yet (versions already there are kept). */
export function missingPackages(specs: string[], listed: Record<string, unknown>): string[] {
  return specs.filter(spec => {
    const at = spec.indexOf('@', 1);
    const name = at > 0 ? spec.slice(0, at) : spec;
    return !(name in listed);
  });
}

/** --install: adds missing packages, installs, and makes the first git commit of a new repo (like the old .sh scripts). */
export async function installProject(
  type: string,
  projectDir: string,
  libSpec = 'latest',
  run: Runner = spawnRunner,
): Promise<void> {
  if (!isSharedLibType(type)) throw new Error(`--install is only for shared-lib types, not ${type}.`);
  const plan = planFor(type, libSpec);
  const manifest = await Bun.file(join(projectDir, 'package.json')).json() as {
    dependencies?: Record<string, unknown>;
    devDependencies?: Record<string, unknown>;
  };
  const listed = { ...manifest.dependencies, ...manifest.devDependencies };
  const add = plan.manager === 'bun' ? ['bun', 'add'] : ['npm', 'install', '--save'];
  const addDev = plan.manager === 'bun' ? ['bun', 'add', '-d'] : ['npm', 'install', '--save-dev'];

  const missing = missingPackages(plan.dependencies, listed);
  const missingDev = missingPackages(plan.devDependencies, listed);
  if (missing.length) await must(run([...add, ...missing], projectDir), `${plan.manager} add`);
  if (missingDev.length) await must(run([...addDev, ...missingDev], projectDir), `${plan.manager} add -d`);
  await must(run([plan.manager, 'install'], projectDir), `${plan.manager} install`);

  if (!await Bun.file(join(projectDir, '.git', 'HEAD')).exists()) {
    await run(['git', 'init', '-q'], projectDir);
    await run(['git', 'add', '-A'], projectDir);
    await run(['git', 'commit', '-q', '-m', `Initial ${type} project from dff-script`], projectDir);
  }
}

async function must(result: Promise<number>, label: string): Promise<void> {
  const code = await result;
  if (code !== 0) throw new Error(`${label} failed (exit ${code}).`);
}
