import { spawnSync } from 'node:child_process';
type Log = (line: string) => void;
/** Turns psql's stderr into a short explanation with a next step. */
export function explainPsqlError(stderr: string, ctx: { host: string; port: string; db: string; user: string; su: string }): string {
  const raw = stderr.replace(/^psql: error: /gm, '').trim();
  if (/connection refused|could not connect|timeout expired|Connection timed out/i.test(raw))
    return `Cannot connect to PostgreSQL at ${ctx.host}:${ctx.port}. Check that the server is running, the host and port are correct, and your firewall or SSH tunnel allows it.`;
  if (/could not translate host name|Name or service not known|nodename nor servname/i.test(raw))
    return `Host '${ctx.host}' was not found. Check the host name.`;
  if (/password authentication failed/i.test(raw))
    return `Login failed for '${ctx.su}': wrong password. Check the su:supass argument.`;
  if (/role ".*" does not exist/i.test(raw))
    return `The admin role '${ctx.su}' does not exist on this server. Check the su:supass argument.`;
  if (/database ".*" does not exist/i.test(raw))
    return `Database '${ctx.db}' does not exist.`;
  if (/permission denied|must be (owner|superuser)|must have CREATEROLE|permission to create/i.test(raw))
    return `'${ctx.su}' is not allowed to do this (needs CREATEROLE and CREATEDB, or superuser). Server said: ${raw}`;
  if (/already exists/i.test(raw)) return `Already exists: ${raw}`;
  return raw || 'psql failed without a message.';
}
export async function createPostgresDB(
  host: string,
  port: string,
  db: string,
  user: string,
  pass: string,
  su: string,
  suPass: string,
  log: Log = console.log,
): Promise<void> {
  // The admin password only travels in the environment; the user password only in the CREATE USER literal.
  const mask = (text: string) => text.split(`'${pass.replace(/'/g, "''")}'`).join("'***'");
  const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\$`])/g, '\\$1')}"`);
  // Runs psql as the superuser without a shell and prints the command (passwords masked).
  const psql = (database: string, sql: string[], capture = false): string => {
    const args = ['-h', host, '-p', port, '-U', su, '-d', database, '-v', 'ON_ERROR_STOP=1', ...(capture ? ['-t'] : []), ...sql.flatMap(s => ['-c', s])];
    log(mask(`$ PGPASSWORD=*** psql ${args.map(quote).join(' ')}`));
    const result = spawnSync('psql', args, {
      env: { ...process.env, PGPASSWORD: suPass },
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    if (result.error) {
      const missing = (result.error as NodeJS.ErrnoException).code === 'ENOENT';
      throw new Error(missing ? 'psql was not found. Install the PostgreSQL client and make sure psql is on your PATH.' : result.error.message);
    }
    if (result.status !== 0) throw new Error(mask(explainPsqlError(result.stderr, { host, port, db, user, su })));
    if (!capture && result.stdout.trim()) log(result.stdout.trim());
    return capture ? result.stdout : '';
  };
  const lit = (value: string) => `'${value.replace(/'/g, "''")}'`;
  const ident = (value: string) => `"${value.replace(/"/g, '""')}"`;
  log(`Checking if user '${user}' exists...`);
  const userExists = psql('postgres', [`SELECT 1 FROM pg_roles WHERE rolname = ${lit(user)};`], true).trim() === '1';
  if (!userExists) {
    log(`Creating user '${user}'...`);
    psql('postgres', [`CREATE USER ${ident(user)} WITH PASSWORD ${lit(pass)};`]);
  } else {
    log(`User '${user}' already exists.`);
  }
  log(`Checking if database '${db}' exists...`);
  const dbExists = psql('postgres', [`SELECT 1 FROM pg_database WHERE datname = ${lit(db)};`], true).trim() === '1';
  if (!dbExists) {
    log(`Creating database '${db}'...`);
    psql('postgres', [`CREATE DATABASE ${ident(db)} OWNER ${ident(user)};`]);
  } else {
    log(`Database '${db}' already exists.`);
  }
  log(`Granting privileges on database '${db}'...`);
  psql('postgres', [`GRANT ALL PRIVILEGES ON DATABASE ${ident(db)} TO ${ident(user)};`]);
  log(`Granting privileges on all schemas in database '${db}'...`);
  const u = ident(user);
  psql(db, [
    `DO $$ DECLARE s text; BEGIN FOR s IN SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%' LOOP EXECUTE format('GRANT ALL ON SCHEMA %I TO %I', s, ${lit(user)}); EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO %I', s, ${lit(user)}); EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO %I', s, ${lit(user)}); EXECUTE format('GRANT ALL ON ALL ROUTINES IN SCHEMA %I TO %I', s, ${lit(user)}); END LOOP; END $$;`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(su)} GRANT ALL ON SCHEMAS TO ${u};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(su)} GRANT ALL ON TABLES TO ${u};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(su)} GRANT ALL ON FUNCTIONS TO ${u};`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(su)} GRANT ALL ON TYPES TO ${u};`,
  ]);
  log('Database setup completed successfully.');
}
