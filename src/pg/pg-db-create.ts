import { execSync } from 'node:child_process';

export async function createPostgresDB(
  host: string,
  port: string,
  db: string,
  user: string,
  pass: string,
  su: string,
  suPass: string
): Promise<void> {
  // Escape single quotes in passwords for SQL
  const passEscaped = pass.replace(/'/g, "''");
  const suPassEscaped = suPass.replace(/'/g, "''");

  // Check if user exists
  console.log(`Checking if user '${user}' exists...`);
  const userCheck = execSync(`PGPASSWORD="${suPass}" psql -h "${host}" -p "${port}" -U "${su}" -d postgres -t -c "SELECT 1 FROM pg_roles WHERE rolname = '${user}';"`, { stdio: 'pipe', encoding: 'utf8' });
  const userExists = userCheck.trim() === '1';

  if (!userExists) {
    console.log(`Creating user '${user}'...`);
    execSync(`PGPASSWORD="${suPass}" psql -h "${host}" -p "${port}" -U "${su}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE USER ${user} WITH PASSWORD '${passEscaped}';"`, { stdio: 'inherit' });
  } else {
    console.log(`User '${user}' already exists.`);
  }

  // Check if database exists
  console.log(`Checking if database '${db}' exists...`);
  const dbCheck = execSync(`PGPASSWORD="${suPass}" psql -h "${host}" -p "${port}" -U "${su}" -d postgres -t -c "SELECT 1 FROM pg_database WHERE datname = '${db}';"`, { stdio: 'pipe', encoding: 'utf8' });
  const dbExists = dbCheck.trim() === '1';

  if (!dbExists) {
    console.log(`Creating database '${db}'...`);
    execSync(`PGPASSWORD="${suPass}" psql -h "${host}" -p "${port}" -U "${su}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${db} OWNER ${user};"`, { stdio: 'inherit' });
  } else {
    console.log(`Database '${db}' already exists.`);
  }

  // Grant privileges on database
  console.log(`Granting privileges on database '${db}'...`);
  execSync(`PGPASSWORD="${suPass}" psql -h "${host}" -p "${port}" -U "${su}" -d postgres -v ON_ERROR_STOP=1 -c "GRANT ALL PRIVILEGES ON DATABASE ${db} TO ${user};"`, { stdio: 'inherit' });

  // Grant privileges on all schemas in the database
  console.log(`Granting privileges on all schemas in database '${db}'...`);
  execSync(`PGPASSWORD="${suPass}" psql -h "${host}" -U "${su}" -d "${db}" -v ON_ERROR_STOP=1 -c "DO \$\$ DECLARE s text; BEGIN FOR s IN SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%' LOOP EXECUTE format('GRANT ALL ON SCHEMA %I TO ${user}', s); EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO ${user}', s); EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO ${user}', s); EXECUTE format('GRANT ALL ON ALL ROUTINES IN SCHEMA %I TO ${user}', s); END LOOP; END \$\$;" -c "ALTER DEFAULT PRIVILEGES FOR ROLE ${su} GRANT ALL ON SCHEMAS TO ${user};" -c "ALTER DEFAULT PRIVILEGES FOR ROLE ${su} GRANT ALL ON TABLES TO ${user};" -c "ALTER DEFAULT PRIVILEGES FOR ROLE ${su} GRANT ALL ON FUNCTIONS TO ${user};" -c "ALTER DEFAULT PRIVILEGES FOR ROLE ${su} GRANT ALL ON TYPES TO ${user};"`, { stdio: 'inherit' });

  console.log('Database setup completed successfully.');
}