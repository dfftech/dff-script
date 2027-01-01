#!/bin/bash
# List GitLab groups the token can access, as <group_id>:<group name>
PRIVATE_TOKEN="${GITLAB_TOKEN:-}"
if [[ -z "$PRIVATE_TOKEN" ]]; then
  echo "Error: GITLAB_TOKEN is not set. Run: export GITLAB_TOKEN=<your_token>" >&2
  exit 1
fi
GITLAB_API_URL="https://gitlab.com/api/v4"
page=1
while [[ -n "$page" ]]; do
  headers=$(mktemp)
  body=$(curl --silent --dump-header "$headers" --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
    "$GITLAB_API_URL/groups?per_page=100&page=$page&min_access_level=10&order_by=name&sort=asc")
  if ! echo "$body" | jq -e 'type == "array"' > /dev/null 2>&1; then
    echo "Error: Failed to list groups: $body" >&2
    rm -f "$headers"
    exit 1
  fi
  echo "$body" | jq -r '.[] | "\(.id):\(.full_name)"'
  page=$(grep -i '^x-next-page:' "$headers" | tr -d '\r' | awk '{print $2}')
  rm -f "$headers"
done
