# AGENTS.md

This file provides guidance to AI coding agents (Claude Code and others) working in this repository. It is the canonical agent doc: `CLAUDE.md` files are symlinks to it, so edit this file, not the symlinks.

Product context and the roadmap live in `.claude/PROJECT_CONTEXT.md` and `.claude/PROJECT_PLAN.md` when present. They are local files (`.claude/` is gitignored).

## What this is

An AI-assisted deployment tool. A user signs in with GitHub or GitLab through Supabase Auth and picks a repo. They then chat with an LLM that generates an `sst.config.ts` (SST v3, AWS). The app commits that config to their repo, and a background worker runs `sst deploy` against their AWS account.

There are three separately deployed parts:

| Part | Location | Runtime | Deployed to |
|---|---|---|---|
| Frontend SPA | `/` (`src/`) | Vite + React + TS + shadcn/Tailwind | Vercel (`vercel.json` rewrites everything to `index.html`) and/or Lovable |
| Edge functions | `supabase/functions/*` | Deno | Supabase project `yfezwmgsudmthpcjpbdn` |
| Deployment worker | `worker/` | Node 22 (Docker) | Fly.io app `keight-deployment-worker` |

## Commands

Frontend (repo root). Both `package-lock.json` and `bun.lockb` are checked in; the README uses npm.
```sh
npm run dev        # Vite dev server on port 8080
npm run build      # production build
npm run build:dev  # development-mode build (enables lovable-tagger)
npm run lint       # eslint
npm run comingsoon # local planning board UI for .comingsoon/
```

**Scope:** MVP first. Build what the current task or sprint item asks for and resist scope creep: no multi-cloud, team/org features, billing, or Next.js SSR parity with Vercel yet. SST v3 is the only IaC target. Pulumi is being evaluated as an alternative, so don't introduce it into the code.

Sprint plans and design notes live in `.comingsoon/projects/plan/` (`README.md`, `sprints.json`, and `vault/` notes, written in Russian). They are the current roadmap. The current sprint (MVP) is a "stub project" mode: the user connects their AWS account through an IAM role with an ExternalId, and real resources are deployed with placeholder code and no repo analysis. Read the relevant `vault/tech/*.md` note before working on a sprint item.

Worker (`cd worker`):
```sh
npm run build && npm start   # tsc -> dist/, then node dist/index.js
npm run dev                  # ts-node src/index.ts
fly deploy                   # Dockerfile runs the build itself
```

Edge functions: each function with a `deno.json` has a `serve` task (`deno run --allow-net --allow-env index.ts`). `validate-infrastructure` has no `deno.json`. Deno isn't installed locally; type-check with `npx --yes deno check <fn>/index.ts` from `supabase/functions/`. Shared code lives in `supabase/functions/_shared/`.

**There are no tests and no test runner** in any of the three parts. To verify a change, run `npm run lint` and `npm run build` for the frontend, and `npm run build` (tsc) for the worker.

The Vite dev server and the worker's `/health` server both bind port 8080, so they collide if you run both locally.

## Architecture

### The `deployments` table is the job queue
- The `deploy-project`, `validate-infrastructure` and `connect-aws` edge functions check the caller's JWT with the anon key. They then insert a `status: 'pending'` row with the service-role key.
- The worker (`worker/src/index.ts`) polls every 10s. It takes the oldest pending row and processes jobs one at a time. The pick is a plain SELECT, not an atomic claim, so the worker assumes a **single instance**. `fly.toml` pins `max_machines_running = 1`, and the worker README's `fly scale count 2` would cause double-processing.
- Deploy status progression: `pending → cloning → installing → preparing → deploying → completed | failed`. Logs are appended to `deployments.logs`, and `deployed_url` is extracted at the end. The frontend polls these rows for progress.

### Job types (`deployments.job_type`)
- **`deploy`** (default) clones the repo, installs dependencies, runs `sst install`, then runs `sst deploy --stage <stage>`. It deploys what is **committed in the user's repo**, not anything stored in the DB. The clone uses `repo_url` as-is with no token (the `git_token` column is unused), so only public repos deploy today.
- **`validate`** clones the repo, writes the draft `generated_sst_config` into the workspace, and runs `tsc --noEmit`. On failure it sets `validation_error`. It gets no AWS credentials.
- **`verify_aws`** has no repo (`repo_url` is NULL). It assumes the role of `aws_connection_id` and calls GetCallerIdentity, then sets `aws_connections.status` to `verified` (with `account_id`) or `failed` (with a readable `error`).

### Deploying into the customer's AWS account
- A user connects an account on the `/aws-connections` page (`src/pages/AwsConnections.tsx`, which calls `connect-aws` through `src/services/awsConnections.ts`). Dashboard Deploy uses the user's verified connection, or asks which one if there are several. In `connect-aws`, the `start` action creates an `aws_connections` row with a server-generated `external_id`. The user then creates the role from `infra/aws/keight-deploy-role.yaml` (CloudFormation quick-create link, if `AWS_ROLE_TEMPLATE_URL` is set). The `verify` action takes the role ARN and queues a `verify_aws` job.
- `deploy-project` requires `awsConnectionId`, which must be the caller's and `verified`; otherwise it returns 400. The check is in `supabase/functions/_shared/awsConnection.ts`, for reuse by future job launchers. The worker repeats the check when it runs the job.
- The worker (`worker/src/awsCredentials.ts`) assumes the role with the connection's ExternalId before **each** SST step (`sst install`, `sst deploy`, `sst unlock`). The temporary credentials go only into that child process's env.
- Temporary fallback: while `ALLOW_PLATFORM_ACCOUNT_DEPLOYS=true` (set on both the edge functions and the worker), a deploy without a connection goes into the platform's own AWS account, as before. Once it's off, the platform IAM user needs only `infra/aws/platform-user-policy.json` (`sts:AssumeRole` on `role/KeightAIDeploy*`).
- `worker/src/secrets.ts` must stay the first import in `worker/src/index.ts`. It reads the AWS keys, the Supabase service-role key, `ZAI_API_KEY` and `GITHUB_TOKEN`, then **deletes them from `process.env`**, because every child process (npm lifecycle scripts, the user's framework build inside `sst deploy`) runs untrusted repo code. Read secrets from that module, never from `process.env`.

### Generate → validate → self-correct loop (frontend-driven)
The loop lives in `src/components/wizard/ChatInterface.tsx`:
1. It calls `generate-infrastructure` and gets back an `sstConfig`.
2. It queues a validate job and polls it (3s interval, 90s timeout).
3. On failure it calls `generate-infrastructure` again with `previousAttempt: { sstConfig, validationError }`, up to `MAX_VALIDATION_ATTEMPTS` (3).

Validation **fails open**: a timeout or error returns `skipped`, and the user is not blocked.

When the user clicks **Push to GitHub/GitLab** in the code preview panel (`CodePreviewPanel.tsx`), the frontend commits `sst.config.ts`, `package.json`, and `next.config.ts` patches **directly to the user's repo**. It uses the OAuth `session.provider_token`. `src/services/repoApi.ts` provides one interface over `githubApi.ts` and `gitlabApi.ts`.

### LLM provider
Both `supabase/functions/generate-infrastructure` and `worker/src/knowledgeLibrarian.ts` use the Z.ai chat-completions API, model `glm-5.1`, with `response_format: json_object` and the `ZAI_API_KEY` env var. The system prompt is in `generate-infrastructure/prompts.ts`. Repo signals come from the `analyze-repository` edge function: framework, AWS SDK imports, env vars, and DB libraries.

### Shared knowledge library (cross-tenant)
- After every job, the worker runs `analyzeDeploymentForKnowledge` fire-and-forget. It reads the config and logs, then creates or updates rows in `knowledge_articles` and `knowledge_entries`.
- `generate-infrastructure/knowledge.ts` pulls matching articles into the prompt by tag overlap. It fails open and returns `''` on any error.
- `deployments` rows are not permanent. The worker calls the `prune_deployments()` SQL function hourly, which deletes validate jobs after 1 day and failed deploys after 7 days, always keeping each user's latest deploy per repo. `knowledge_entries` keeps its own scrubbed log excerpt (`raw_signal`), and its `deployment_id` is set to NULL on delete. That NULL update is the only change the append-only trigger allows.
- `knowledge_articles` is shared across all customers. `worker/src/knowledgeScrub.ts` redacts account IDs, ARNs, repo URLs, emails, and IPs before the LLM sees the logs. `containsIdentifiers` also refuses to persist any article whose output still contains them. Keep both guards in place.
- `knowledge.ts` queries PostgREST with raw `fetch` **on purpose**, because supabase-js's realtime/`ws` dependency breaks in the Deno edge runtime. Don't refactor it to supabase-js.

### Worker invariants (see comments in `worker/src/deploymentProcessor.ts`)
- `NODE_ENV` is stripped from the env passed to dependency installs. Fly sets `NODE_ENV=production`, which would make npm skip devDependencies. Without the `typescript` devDependency, `npx tsc` would fetch an unrelated npm package called "tsc" and every validate job would fail.
- The heap cap must be set as `--max-old-space-size` inside `NODE_OPTIONS` (currently 1024, inside a 2GB VM). `NODE_MAX_OLD_SPACE_SIZE` is not a real Node setting.
- If SST output reports a "concurrent update" lock, the worker runs `sst unlock` and retries.
- SIGTERM/SIGINT handlers signal the active `sst deploy` so it releases its state lock instead of leaving it stale.
- Workspaces live in `/tmp/deployments/<id>` and are deleted after each job. The knowledge analysis reads `sst.config.ts` before cleanup.

## Environment variables
- **Frontend:** none. The Supabase URL and anon key are hardcoded in the generated `src/integrations/supabase/client.ts`.
- **Edge functions:** `ZAI_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, plus `ALLOW_PLATFORM_ACCOUNT_DEPLOYS` (temporary fallback) and `AWS_ROLE_TEMPLATE_URL` (S3 URL of the role template, for the quick-create link).
- **Worker (Fly secrets):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (the platform IAM user, used for `sts:AssumeRole`), `AWS_REGION`, `ZAI_API_KEY`, `ALLOW_PLATFORM_ACCOUNT_DEPLOYS`, and optionally `GITHUB_TOKEN`.

## Stale or generated files — trust the code
- `docs/diagrams/*.mmd` say the LLM is Gemini, and `.env.example` lists `OPENAI_API_KEY`. Both are outdated: the code uses Z.ai (`ZAI_API_KEY`). `worker/README.md` also omits `ZAI_API_KEY`. (`.claude/PROJECT_CONTEXT.md` and `.claude/PROJECT_PLAN.md` are kept current.)
- `README.md` is Lovable boilerplate. Pushes to this repo sync to the Lovable project.
- `src/integrations/supabase/client.ts` and `types.ts` are auto-generated, so don't hand-edit them. After a schema change, regenerate with `npx supabase gen types typescript --project-id yfezwmgsudmthpcjpbdn > /tmp/types.ts`, check the result, then copy it over `types.ts`. Writing straight into `types.ts` can leave CLI log lines at the top of the file, which once broke the type check.
- SQL migrations are in `supabase/migrations/`, including the knowledge-library tables and their seed data. They are applied by hand in the Supabase SQL editor, not with `supabase db push`, so a new migration file has no effect until someone runs it. `.gitignore` contains `*/migrations/`, so a **new** migration file is not committed unless added with `git add -f`.
- `src/components/ui/` is shadcn-generated.
- The TS config is loose (`strictNullChecks: false`, `noImplicitAny: false`), and the `@/` import alias maps to `src/`.
