#!/bin/bash
# Create or update a CI/CD variable on a GitLab group
GROUP_ID=$1
KEY_TOKEN=$2
PRIVATE_TOKEN="${GITLAB_TOKEN:-}"
if [[ -z "$PRIVATE_TOKEN" ]]; then
  echo "Error: GITLAB_TOKEN is not set. Run: export GITLAB_TOKEN=<your_token>"
  exit 1
fi
if [[ -z "$GROUP_ID" ]]; then
  echo "Usage: bunx dff-script gitlab-set-group-var <group_id> [key:token]  (default: GITLAB_PUSH_TOKEN:\$GITLAB_TOKEN)"
  exit 1
fi
if [[ -n "$KEY_TOKEN" ]]; then
  if [[ "$KEY_TOKEN" != *:* ]]; then
    echo "Error: second argument must be key:token"
    exit 1
  fi
  KEY="${KEY_TOKEN%%:*}"
  VALUE="${KEY_TOKEN#*:}"
else
  KEY="GITLAB_PUSH_TOKEN"
  VALUE="$PRIVATE_TOKEN"
fi
if [[ -z "$KEY" || -z "$VALUE" ]]; then
  echo "Error: key and token must not be empty"
  exit 1
fi
GITLAB_API_URL="https://gitlab.com/api/v4"
URL="$GITLAB_API_URL/groups/$GROUP_ID/variables"
status=$(curl --silent --output /dev/null --write-out '%{http_code}' \
  --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" "$URL/$KEY")
if [[ "$status" == "200" ]]; then
  action="updated"
  code=$(curl --silent --output /tmp/gl-var.$$ --write-out '%{http_code}' --request PUT \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
    --form "value=$VALUE" --form "masked=true" --form "protected=true" --form "raw=true" "$URL/$KEY")
elif [[ "$status" == "404" ]]; then
  action="created"
  code=$(curl --silent --output /tmp/gl-var.$$ --write-out '%{http_code}' --request POST \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
    --form "key=$KEY" --form "value=$VALUE" --form "masked=true" --form "protected=true" --form "raw=true" "$URL")
else
  echo "Error: cannot read group $GROUP_ID variables (HTTP $status). Check group id and token."
  rm -f /tmp/gl-var.$$
  exit 1
fi
if [[ "$code" == "200" || "$code" == "201" ]]; then
  echo "✓ Variable $KEY $action on group $GROUP_ID"
  rm -f /tmp/gl-var.$$
else
  echo "✗ Failed (HTTP $code): $(cat /tmp/gl-var.$$)"
  rm -f /tmp/gl-var.$$
  exit 1
fi
