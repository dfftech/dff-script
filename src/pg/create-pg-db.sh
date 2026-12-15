#!/bin/bash

# Check if exactly 3 arguments are provided
if [ "$#" -ne 3 ]; then
    echo "Usage: $0 <host:port:db> <user:pass> <su:supass>"
    echo "Example: $0 161.97.170.57:5555:astropeace app_user:AstroPass999 root:DffAdmin224"
    exit 1
fi

# Parse arguments
IFS=':' read -r host port db <<< "$1"
IFS=':' read -r user pass <<< "$2"
IFS=':' read -r su suPass <<< "$3"

# Escape single quotes in passwords for SQL
pass_escaped=${pass//\'/\'\'}
suPass_escaped=${suPass//\'/\'\'}

# Create user and database
echo "Creating user '$user' and database '$db'..."
PGPASSWORD="$suPass" psql -h "$host" -p "$port" -U "$su" -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE USER $user WITH PASSWORD '$pass_escaped';" \
  -c "CREATE DATABASE $db OWNER $user;" \
  -c "GRANT ALL PRIVILEGES ON DATABASE $db TO $user;"

# Grant privileges on all schemas in the database
echo "Granting privileges on all schemas in database '$db'..."
PGPASSWORD="$suPass" psql -h "$host" -p "$port" -U "$su" -d "$db" -v ON_ERROR_STOP=1 \
  -c "DO \$\$ DECLARE s text; BEGIN FOR s IN SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%' LOOP EXECUTE format('GRANT ALL ON SCHEMA %I TO $user', s); EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO $user', s); EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO $user', s); EXECUTE format('GRANT ALL ON ALL ROUTINES IN SCHEMA %I TO $user', s); END LOOP; END \$\$;" \
  -c "ALTER DEFAULT PRIVILEGES FOR ROLE $su GRANT ALL ON SCHEMAS TO $user;" \
  -c "ALTER DEFAULT PRIVILEGES FOR ROLE $su GRANT ALL ON TABLES TO $user;" \
  -c "ALTER DEFAULT PRIVILEGES FOR ROLE $su GRANT ALL ON FUNCTIONS TO $user;" \
  -c "ALTER DEFAULT PRIVILEGES FOR ROLE $su GRANT ALL ON TYPES TO $user;"

echo "Database setup completed successfully."