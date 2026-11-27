#!/bin/bash

GROUP_ID=$1
PROJECT_PATH=${2:-$(basename "$PWD")}
GITLAB_API_URL="https://gitlab.com/api/v4"
PRIVATE_TOKEN="${GITLAB_TOKEN:-}"
if [[ -z "$PRIVATE_TOKEN" ]]; then
  echo "Error: GITLAB_TOKEN is not set. Run: export GITLAB_TOKEN=<your_token>"
  exit 1
fi

if [[ -z "$GROUP_ID" || -z "$PROJECT_PATH" ]]; then
  echo "Usage: bunx dff-script gitlab-set-project <group_id> [project_path]  (default: current folder name)"
  exit 1
fi

# This folder's .git is replaced and all its files are pushed, so never run from home or /
if [[ "$PWD" == "$HOME" || "$PWD" == "/" ]]; then
  echo "Error: run this inside the project folder, not $PWD"
  exit 1
fi

echo "project path '$PROJECT_PATH'"
echo "Checking if project '$PROJECT_PATH' exists under group ID $GROUP_ID..."

PROJECT_ID=$(curl --silent --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
  "$GITLAB_API_URL/groups/$GROUP_ID/projects?search=$PROJECT_PATH" | \
  jq ".[] | select(.path==\"$PROJECT_PATH\") | .id")

if [[ -z "$PROJECT_ID" ]]; then
  echo "Project not found. Creating project..."
  CREATE_RESPONSE=$(curl --silent --request POST "$GITLAB_API_URL/projects" \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
    --header "Content-Type: application/json" \
    --data "{
      \"name\": \"$PROJECT_PATH\",
      \"path\": \"$PROJECT_PATH\",
      \"namespace_id\": $GROUP_ID,
      \"initialize_with_readme\": true
    }")

  PROJECT_ID=$(echo "$CREATE_RESPONSE" | jq -r '.id')
  if [[ "$PROJECT_ID" == "null" || -z "$PROJECT_ID" ]]; then
    echo "Failed to create project."
    echo "$CREATE_RESPONSE"
    exit 1
  fi
  echo "Created project with ID: $PROJECT_ID"
else
  echo "Project exists with ID: $PROJECT_ID"
fi

# Get the current default branch
DEFAULT_BRANCH=$(curl --silent --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
  "$GITLAB_API_URL/projects/$PROJECT_ID" | jq -r '.default_branch')

echo "Current default branch: $DEFAULT_BRANCH"

# Create target branches from the default branch
for BRANCH in dev qat stg prd; do
  echo "Creating branch '$BRANCH'..."
  curl --silent --request POST "$GITLAB_API_URL/projects/$PROJECT_ID/repository/branches" \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
    --data "branch=$BRANCH&ref=$DEFAULT_BRANCH" > /dev/null
done

# Set default branch to "dev"
echo "Setting 'dev' as default branch..."
curl --silent --request PUT "$GITLAB_API_URL/projects/$PROJECT_ID" \
  --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
  --header "Content-Type: application/json" \
  --data "{
    \"default_branch\": \"dev\"
  }" > /dev/null

# Delete main branch if it's not needed
if [[ "$DEFAULT_BRANCH" != "dev" ]]; then
  echo "Deleting old default branch '$DEFAULT_BRANCH'..."
  curl --silent --request DELETE "$GITLAB_API_URL/projects/$PROJECT_ID/repository/branches/$DEFAULT_BRANCH" \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" > /dev/null
fi

# Protect branches with appropriate settings
echo "Configuring branch protections..."

for BR in dev qat stg prd; do
  # Unprotect if already protected
  curl --silent --request DELETE "$GITLAB_API_URL/projects/$PROJECT_ID/protected_branches/$BR" \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" > /dev/null

  if [[ "$BR" == "dev" ]]; then
    echo "Protecting '$BR' with force push allowed..."
    curl --silent --request POST "$GITLAB_API_URL/projects/$PROJECT_ID/protected_branches" \
      --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
      --header "Content-Type: application/json" \
      --data "{
        \"name\": \"$BR\",
        \"push_access_level\": 40,
        \"merge_access_level\": 40,
        \"allow_force_push\": true
      }" > /dev/null
  else
    echo "Protecting '$BR' with standard settings..."
    curl --silent --request POST "$GITLAB_API_URL/projects/$PROJECT_ID/protected_branches" \
      --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
      --header "Content-Type: application/json" \
      --data "{
        \"name\": \"$BR\",
        \"push_access_level\": 0,
        \"merge_access_level\": 40
      }" > /dev/null
  fi

  echo "Configured protection for branch '$BR'"
done

if [[ -f ".gitignore"  ]]; then
  echo "Preparing to commit .gitignore to dev branch..."

  GITIGNORE_CONTENT=$(<.gitignore)

  COMMIT_DATA=$(jq -n \
    --arg branch "dev" \
    --arg message "Add .gitignore " \
    --arg gitignore "$GITIGNORE_CONTENT" \
    '{
      branch: $branch,
      commit_message: $message,
      actions: [
        {
          action: "create",
          file_path: ".gitignore",
          content: $gitignore
        }
      ]
    }')

  RESPONSE=$(curl --silent --request POST \
    "$GITLAB_API_URL/projects/$PROJECT_ID/repository/commits" \
    --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" \
    --header "Content-Type: application/json" \
    --data "$COMMIT_DATA")

  if echo "$RESPONSE" | jq -e '.id' > /dev/null; then
    echo "Files successfully committed to dev branch."
  else
    echo "Error committing files:"
    echo "$RESPONSE"
  fi
else
  echo "Missing .gitignore or .dockerignore files in local directory."
fi

TARGET_BRANCH="dev"
# Push every file in the current folder to $TARGET_BRANCH with a fresh git history
SSH_URL=$(curl --silent --header "PRIVATE-TOKEN: $PRIVATE_TOKEN" "$GITLAB_API_URL/projects/$PROJECT_ID" | jq -r '.ssh_url_to_repo')
if [[ -z "$SSH_URL" || "$SSH_URL" == "null" ]]; then
  echo "Error: could not get the repository URL. Files were not pushed."
  exit 1
fi

if [[ -e .git ]]; then
  echo "Removing existing .git in $PWD..."
  rm -rf .git
fi

echo "Adding all files in $PWD to '$TARGET_BRANCH'..."
git init -q
git checkout -q -b "$TARGET_BRANCH"
git remote add origin "$SSH_URL"
# Build on top of what is already on the remote branch (README/.gitignore), so the push is a normal push
if git fetch -q origin "$TARGET_BRANCH" 2>/dev/null; then
  git reset -q "origin/$TARGET_BRANCH"
fi
git add -A
if git diff --cached --quiet; then
  echo "Nothing new to commit."
else
  git commit -q -m "Add project files"
fi
if git push -u origin "$TARGET_BRANCH"; then
  echo "Pushed all files to '$TARGET_BRANCH'."
else
  echo "Error: push to '$TARGET_BRANCH' failed."
  exit 1
fi

echo "Done."
