# dff-script

A Bun 1.4 CLI that generates files from [sss-hbs](https://github.com/dfftech/sss-hbs) templates. Mapping and Handlebars sources are read from that repository. CSV mapping uses `CsvToJson` from `dff-util`; rendering uses `CallHbs`.

```sh
bunx dff-script list
bunx dff-script hbs-cd-config '{"tenant":"TENANT","module":"astropeace"}'
bunx dff-script hbs-cd-ms '{"tenant":"TENANT","module":"astropeace","name":"auth","type":"ms"}'
bunx dff-script hbs-cd-ms TENANT:astropeace:auth:ms
bunx dff-script hbs-web-module user
```

### Project folder

For every `hbs-<type>` whose data has `module` and `name` (`cd-ms`, `cd-web`, `ci-*`, `ops`, `encore-ops`, `shared-lib-*`, ...)
the files go into the project folder, found in this order (names in lower case, for example `astropeace-auth`,
`astropeace-auth-ms`, `tenant-astropeace-auth-ms`, `tenant-astropeace-auth`):

1. the current folder, when its name is `<module>-<name>`, `<module>-<name>-<type>`, `<tenant>-<module>-<name>-<type>` or `<tenant>-<module>-<name>`;
2. a sub-folder of the current folder with one of those names (case ignored);
3. otherwise a new `./<module>-<name>-<type>` folder.

Data without `module` and `name` (for example `hbs-cd-config TENANT:astropeace`, `hbs-gitignore`, `hbs-web-module user`)
writes into the current folder as before. The CLI prints the folder it used.

`list` reads [hbs.csv](https://github.com/dfftech/sss-hbs/blob/main/hbs.csv) (and the optional top-level `mapping.csv`) and prints every type with an `hbs-` prefix, for example `hbs-cd-config`, `hbs-cd-ms`, `hbs-ops`, `hbs-shared-lib-pg` and `hbs-gitignore`.

`dump-<id>` copies a folder (with its sub-folders) or a single file listed in sss-hbs [dump.csv](https://github.com/dfftech/sss-hbs/blob/main/dump.csv) (`id,path`) into the same path under the current directory. A missing folder is created; files that already exist are skipped.
```sh
bunx dff-script dump-migrations   # ./assets/migrations
bunx dff-script dump-env          # ./assets/docs/rest/.env
```
Unquoted object keys are also accepted:

```sh
bunx dff-script hbs-cd-ms '{tenant:"TENANT", module:"astropeace", name:"auth", type:"ms"}'
```

For templates that only need a `name`, a plain string is accepted as shorthand for `{"name":"..."}`:

```sh
bunx dff-script hbs-web-module user
```

Colon-separated strings are also accepted as shorthand for common fields:

```sh
bunx dff-script hbs-cd-ms TENANT:astropeace:auth:ms
bunx dff-script hbs-cd-ms TENANT:astropeace:auth
bunx dff-script hbs-cd-config TENANT:astropeace
```

These map to `tenant:module:name:type`, with `name` and `type` optional. A single value like `user` or `dff` maps to `{"name":"..."}`.

These registry commands work after the package is published. To run from this repository now:

```sh
bun install
bun run build
cd /path/to/your/app
bun /Volumes/work/github/dff-script/dist/cli.js list
bun /Volumes/work/github/dff-script/dist/cli.js hbs-cd-config '{"tenant":"TENANT","module":"astropeace"}'
bun /Volumes/work/github/dff-script/dist/cli.js hbs-cd-ms '{"tenant":"TENANT","module":"astropeace","name":"auth","type":"ms"}'
bun /Volumes/work/github/dff-script/dist/cli.js hbs-cd-ms TENANT:astropeace:auth:ms
bun /Volumes/work/github/dff-script/dist/cli.js hbs-web-module user
```

Each type has its own mapping file, `<type>/mapping.csv` in [sss-hbs](https://github.com/dfftech/sss-hbs); `list` starts from `hbs.csv`. The `hbs-` prefix is stripped to get the mapping type (`hbs-cd-ms` → `cd-ms`). Its rows drive path, filename prefix, overwrite, and whether the file is rendered. A top-level `mapping.csv` is optional and only used for types without their own file.

| Column | Role |
| --- | --- |
| `type` | Selected by the command after `hbs-` |
| `path` | Directory under the current project (`.` is the project root) |
| `name` | Output filename, after an optional rendered prefix |
| `prefix` | Optional Handlebars prefix rendered with `CallHbs` |
| `overwrite` | `true` replaces an existing file; `false` leaves it in place |
| `hbs` | `true` renders the template with `CallHbs`; `false` copies it as-is |

## Projects: shared-lib-pg and shared-lib-web

These types create a whole project in a new folder of the current directory (they replace `shared-lib-pg.sh` and
`shared-lib-web.sh`). The `.hbs` templates are in [sss-hbs](https://github.com/dfftech/sss-hbs) (`<type>/<file>.hbs`),
and their mapping (type, folder, file name, prefix, overwrite, hbs) is
in one CSV per type, next to the templates (`shared-lib-pg/mapping.csv`, `shared-lib-web-spa/mapping.csv`, ...), with
the same columns as [mapping.csv](https://github.com/dfftech/sss-hbs/blob/main/mapping.csv). Files are rendered with
`CallHbs` from `dff-util`.

### One mapping file per type

Every type (`cd-config`, `cd-ms`, `gitignore`, `encore-ops`, `ops`, `shared-lib-*`) has `<type>/mapping.csv` in sss-hbs.
`hbs-<type>` reads that file first and falls back to rows of a top-level `mapping.csv`, which is optional (a missing file is ignored). `hbs.csv` (header `type`) lists the
types that have their own file, so `list` shows them. To add a type: create `<type>/<file>.hbs` and `<type>/mapping.csv`, then
add the type name to `hbs.csv`; no dff-script release is needed.

`ops` holds the old flat templates (`ops/<name>.hbs`; mapping `name` is `template|output file`):

```sh
bunx dff-script hbs-ops '{"tenant":"TENANT","module":"astropeace","name":"auth","type":"ms","token":"...","url":"auth.example.com","addon":{"ns":"dev","port":3000,"url":"api.example.com","branch":"dev"}}'
```

```sh
cd /Volumes/work/poc
bunx dff-script hbs-shared-lib-pg TENANT:ORG_CODE:main:ms --install     # ./org_code-main-ms  (Bun + Elysia + Drizzle service)
bunx dff-script hbs-shared-lib-web-shell TENANT:ORG:web:shell         # ./org-web-shell
bunx dff-script hbs-shared-lib-web-mfe TENANT:ORG:orders:mfe          # ./org-orders-mfe
bunx dff-script hbs-shared-lib-web-spa TENANT:ADMIN:web:spa           # ./admin-web-spa
```

Data is `tenant:module:name:type` (all four required: tenant `TENANT`, module = organisation code, name `main`, type `ms`, so `TENANT:ORG_CODE:main:ms` -> `org_code-main-ms`) or JSON (`{"tenant":"TENANT","module":"ORG_CODE","name":"main","type":"ms","libSpec":"latest"}`). The port is always the default for the type (table below); only JSON `port` overrides it. `ORG_CODE` stands for your organisation code.

| Type | Folder | Default base | Default port |
| --- | --- | --- | --- |
| `shared-lib-pg` | `<module>-<name>-<type>` (`TENANT:ORG_CODE:main:ms` = `org_code-main-ms`) | `CORE` | 4000 |
| `shared-lib-web-spa` | `<module>-<name>-<type>` | `ORG` | 5173 |
| `shared-lib-web-shell` | `<module>-<name>-<type>` | `ORG` | 9000 |
| `shared-lib-web-mfe` | `<module>-<name>-<type>` | `ORG` | 5187 |

The folder follows the [project folder](#project-folder) rules: run inside `org_code-main`, `org_code-main-ms`,
`tenant-org_code-main-ms` or `tenant-org_code-main` (or next to one of them) and the files go there; otherwise
`./org_code-main-ms` is created. `--install` runs in that same folder.

- Every shared-lib type writes `.gitlab-ci.yml`, a `Dockerfile` and an allow-list `.dockerignore`. `shared-lib-pg`: Bun distroless image (port 8080). Web types (Vite, not Next.js): Bun build, then `nginx:1.31-alpine` serving `dist/` on port 80 (nginx config written by a single-line `RUN`, Kaniko-safe: SPA fallback for spa/shell, CORS for mfe). At container start `REACT_APP_*` variables are written to `env.js` (`window.env`), so settings change without a rebuild.
- The `.gitlab-ci.yml` (kaniko build, then update the image tag in the CD repo). Its values come from
  `tenant:module:name:type` (for example `TENANT:ORG_CODE:main:ms`): runner tag and group `{{tenant}}-{{module}}` = `tenant-org_code`, CD project
  `tenant-org_code/org_code-cd`, CD file `org_code-main-ms.deploy.yaml`. `tenant` is required.
  JSON `cdBranch` (default `main`) and `cdPath` (default `dev`) change the CD branch and folder. The pipeline builds `./Dockerfile`
  and needs the `GITLAB_PUSH_TOKEN` variable in GitLab.
- Existing files are kept (`overwrite` is `false`), so running the command again only adds missing files.
- `--install` adds the packages `package.json` does not list yet, installs (`bun` for the service, `npm` for the web
  projects) and makes the first git commit of a new repo. Without it only the files are written.
- Mapping `name` accepts `template|file`: `src.modules.a.hooks.data.ts|data.ts` reads the template
  `src.modules.a.hooks.data.ts.hbs` and writes `data.ts` (used where one folder-less template name would repeat).
- Templates use `{{{app}}}`, `{{{base}}}`, `{{{baseLower}}}`, `{{{port}}}`, `{{{previewPort}}}` and `{{{libSpec}}}`.
  Files without placeholders have `hbs=false` and are copied as they are; in rendered files a literal `{{` is written `\{{`.

## GitLab: projects and branches

Set the token once in your shell (it is never stored in the package):

```sh
export GITLAB_TOKEN=glpat-xxxx
```

```sh
cd /Volumes/work/group/dff-ops
bunx dff-script gitlab-get-projects 120757592                              # clone all projects of the group into the current folder (skips existing)

cd /Volumes/work/group/ramorg-edu/academy-auth-ms
bunx dff-script gitlab-set-project 118177136                               # project = current folder name; dev/qat/stg/prd branches, dev default

cd /Volumes/work/group/dff-seguria/seguria-migrate
bunx dff-script gitlab-set-project-sb 119132545                            # project = current folder name; single protected main branch
```

```sh
bunx dff-script gitlab-get-groups                                 # prints <group_id>:<group name>, e.g. 149911927:chintech-righterpsoft
bunx dff-script gitlab-set-group-var 120757592                    # GITLAB_PUSH_TOKEN = $GITLAB_TOKEN
bunx dff-script gitlab-set-group-var 120757592 MY_KEY:my-value    # custom key and value
```
The variable is created (masked, protected, not expanded) on the group, or updated when it exists. The group id is required.

Pass a project name as the second argument to use a different name.

Run these inside the project folder. After setting up the GitLab project they push the folder's files:

- If the folder has no `.gitignore`, it is added from sss-hbs first (same as `bunx dff-script hbs-gitignore`).
- An existing `.git` in the folder is deleted, so the old local history is gone.
- A new repo is created on top of the remote branch, all files are added (`.gitignore` is respected) and pushed to `dev`
  (`gitlab-set-project`) or `main` (`gitlab-set-project-sb`). The pushed branch then matches the folder, so remote files
  the folder doesn't have (such as the generated README) are removed in that commit.
- They refuse to run from your home folder or `/`.


Tests: `bun test`. To also render the real templates with Handlebars: `SSS_HBS_DIR=/path/to/sss-hbs bun test`.
