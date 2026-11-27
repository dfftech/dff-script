#!/bin/bash

# Clone all projects from a GitLab group

GROUP_ID=$1
LOCAL_PATH=${2:-.}
PRIVATE_TOKEN="${GITLAB_TOKEN:-}"
if [[ -z "$PRIVATE_TOKEN" ]]; then
  echo "Error: GITLAB_TOKEN is not set. Run: export GITLAB_TOKEN=<your_token>"
  exit 1
fi
GITLAB_API_URL="https://gitlab.com/api/v4"

# Check parameters
if [[ -z "$GROUP_ID" ]]; then
  echo "Usage: bunx dff-script gitlab-get-projects <group_id> [local_path]  (default: current folder)"
  exit 1
fi

# Test API access first
echo "Testing GitLab API access..."
response=$(curl --silent --request GET "$GITLAB_API_URL/groups/$GROUP_ID" \
  --header "PRIVATE-TOKEN: $PRIVATE_TOKEN")

if ! echo "$response" | jq -e '.' > /dev/null 2>&1; then
  echo "Error: Failed to connect to GitLab API or invalid token"
  echo "Response: $response"
  exit 1
fi

# Check if group exists
if echo "$response" | jq -e '.message' > /dev/null 2>&1; then
  echo "Error: Group not found or access denied"
  exit 1
fi

# Create directory and fetch projects
mkdir -p "$LOCAL_PATH"
cd "$LOCAL_PATH"

echo "Fetching projects from group $GROUP_ID..."

# Get first page of projects (limit to 100 for simplicity)
projects=$(curl --silent --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
  "$GITLAB_API_URL/groups/$GROUP_ID/projects?per_page=100" | jq -r '.[] | "\(.path_with_namespace) \(.ssh_url_to_repo)"')

if [[ -z "$projects" ]]; then
  echo "No projects found or error fetching projects"
  exit 1
fi

# Process each project
cloned=0
skipped=0

while read -r project_name ssh_url; do
  if [[ -z "$project_name" || -z "$ssh_url" ]]; then
    continue
  fi

  # Extract just the directory name
  dir_name=$(basename "$project_name")

  if [[ -d "$dir_name" ]]; then
    echo "Skipping existing project: $dir_name"
    skipped=$((skipped + 1))
  else
    echo "Cloning: $dir_name"
    if git clone "$ssh_url" > /dev/null 2>&1; then
      echo "✓ Successfully cloned: $dir_name"
      cloned=$((cloned + 1))
    else
      echo "✗ Failed to clone: $dir_name"
    fi
  fi
done <<< "$projects"

echo "Summary: $cloned cloned, $skipped skipped"
if [[ $cloned -eq 0 && $skipped -eq 0 ]]; then
  echo "Warning: No projects were processed. Check group ID and permissions."
fi
