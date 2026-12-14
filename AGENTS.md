# AGENTS.md

This file provides guidance to AI coding agents (Claude Code and others) working in this repository. It is the canonical agent doc: `CLAUDE.md` files are symlinks to it, so edit this file, not the symlinks.

Product context and the roadmap live in `.claude/PROJECT_CONTEXT.md` and `.claude/PROJECT_PLAN.md` when present. They are local files (`.claude/` is gitignored).

## What this is

An AI-assisted deployment tool. A user signs in with GitHub or GitLab through Supabase Auth and picks a repo. They then chat with an LLM that generates an `sst.config.ts` (SST v3, AWS). The app commits that config to their repo, and a background worker runs `sst deploy` against their AWS account.

There are three separately deployed parts, plus the agent library the worker runs:

| Part | Location | Runtime | Deployed to |
|---|---|---|---|
| Frontend SPA | `/` (`src/`) | Vite + React + TS + shadcn/Tailwind | Vercel (`vercel.json` rewrites everything to `index.html`) and/or Lovable |
| Edge functions | `supabase/functions/*` | Deno | Supabase project `yfezwmgsudmthpcjpbdn` |
| Deployment worker | `worker/` | Node 22 (Docker) | Fly.io app `keight-deployment-worker` |
| Agent | `agent/` (`@keight/agent`) | Node library, no own deploy | Bundled into the worker image (`"file:../agent"`) |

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

Agent (`cd agent`, see `agent/README.md`):
```sh
npm run typecheck && npm test   # unit tests, no network
npm run build                   # dist/, which the worker compiles against
npm run eval                    # eval scenarios against the real model (needs LLM_API_KEY, costs tokens)
```

Worker (`cd worker`; build the agent first):
```sh
npm run build && npm start   # tsc -> dist/, then node dist/index.js
npm run dev                  # ts-node src/index.ts
# Deploy from the REPO ROOT: the image needs both agent/ and worker/.
fly deploy . --config worker/fly.toml --dockerfile worker/Dockerfile
```

Edge functions: each function with a `deno.json` has a `serve` task (`deno run --allow-net --allow-env index.ts`). `validate-infrastructure` has no `deno.json`. Deno isn't installed locally; type-check with `npx --yes deno check <fn>/index.ts` from `supabase/functions/`. Shared code lives in `supabase/functions/_shared/`.

**Only `agent/` has tests** (`npm test`, node:test via tsx). The frontend, edge functions and worker have none. To verify a change, run `npm run lint` and `npm run build` for the frontend, `npm run build` (tsc) for the worker, and `npm run typecheck && npm test` for the agent.

The Vite dev server and the worker's `/health` server both bind port 8080, so they collide if you run both locally.

## Architecture

### The `deployments` table is the job queue
- The `deploy-project`, `validate-infrastructure` and `connect-aws` edge functions check the caller's JWT with the anon key. They then insert a `status: 'pending'` row with the service-role key.
- The worker (`worker/src/index.ts`) polls every 10s. It takes the oldest pending row and processes jobs one at a time. The pick is a plain SELECT, not an atomic claim, so the worker assumes a **single instance**. `fly.toml` pins `max_machines_running = 1`, and the worker README's `fly scale count 2` would cause double-processing.
- A second loop in the same process polls `agent_runs` every 2s (chat generations, see below). Heavy work in both loops goes through one in-process mutex (`worker/src/heavyWorkLock.ts`): the whole deploy pipeline and each validation (clone + install + tsc). This prevents two builds running at once in the 2GB VM, where an OOM mid-`sst deploy` would leave a stale state lock. LLM calls don't take the lock.
- On startup the worker marks `agent_runs` still `running` and validate rows still in progress as `failed` ("worker restarted"). Deploys use `strategy = "immediate"`, so a restart cuts them off. This is only safe because there is a single instance.
- Deploy status progression: `pending → cloning → installing → preparing → deploying → completed | failed`. Logs are appended to `deployments.logs`, and `deployed_url` is extracted at the end. The frontend polls these rows for progress.

### Job types (`deployments.job_type`)
- **`deploy`** (default) clones the repo, installs dependencies, runs `sst install`, then runs `sst deploy --stage <stage>`. It deploys what is **committed in the user's repo**, not anything stored in the DB. The clone uses `repo_url` as-is with no token (the `git_token` column is unused), so only public repos deploy today.
- **`validate`** clones the repo, writes the draft `generated_sst_config` into the workspace, and runs `tsc --noEmit`. On failure it sets `validation_error`. It gets no AWS credentials. Agent runs create these rows themselves through `worker/src/configValidator.ts`: inserted as `validating`, not `pending`, and processed in-process, because queueing would make the run wait for itself. The legacy `validate-infrastructure` edge function still queues `pending` ones.
- **`verify_aws`** has no repo (`repo_url` is NULL). It assumes the role of `aws_connection_id` and calls GetCallerIdentity, then sets `aws_connections.status` to `verified` (with `account_id`) or `failed` (with a readable `error`).

### Deploying into the customer's AWS account
- A user connects an account on the `/aws-connections` page (`src/pages/AwsConnections.tsx`, which calls `connect-aws` through `src/services/awsConnections.ts`). Dashboard Deploy uses the user's verified connection, or asks which one if there are several. In `connect-aws`, the `start` action creates an `aws_connections` row with a server-generated `external_id`. The user then creates the role from `infra/aws/keight-deploy-role.yaml` (CloudFormation quick-create link, if `AWS_ROLE_TEMPLATE_URL` is set). The `verify` action takes the role ARN and queues a `verify_aws` job.
- `deploy-project` requires `awsConnectionId`, which must be the caller's and `verified`; otherwise it returns 400. The check is in `supabase/functions/_shared/awsConnection.ts`, for reuse by future job launchers. The worker repeats the check when it runs the job.
- The worker (`worker/src/awsCredentials.ts`) assumes the role with the connection's ExternalId before **each** SST step (`sst install`, `sst deploy`, `sst unlock`). The temporary credentials go only into that child process's env.
- Temporary fallback: while `ALLOW_PLATFORM_ACCOUNT_DEPLOYS=true` (set on both the edge functions and the worker), a deploy without a connection goes into the platform's own AWS account, as before. Once it's off, the platform IAM user needs only `infra/aws/platform-user-policy.json` (`sts:AssumeRole` on `role/KeightAIDeploy*`).
- `worker/src/secrets.ts` must stay the first import in `worker/src/index.ts`. It reads the AWS keys, the Supabase service-role key, the LLM key (`LLM_API_KEY`/`ZAI_API_KEY`), `LAMINAR_PROJECT_API_KEY` and `GITHUB_TOKEN`, then **deletes them from `process.env`**, because every child process (npm lifecycle scripts, the user's framework build inside `sst deploy`) runs untrusted repo code. Read secrets from that module, never from `process.env`.

### Generate → validate → self-correct loop (server-side, `agent/`)
1. `ChatInterface.tsx` → `src/services/agentRuns.ts` calls the `start-agent-run` edge function. The function validates the body and inserts an `agent_runs` row (`pending`, one active run per user, otherwise 409). The client then polls the row under RLS.
2. The worker (`worker/src/agentRunProcessor.ts`) claims the row atomically and calls `agent.runGeneration`:
   - generate;
   - instant static checks (`agent/src/tools/staticChecks.ts`: v2 syntax, the `$config` skeleton);
   - the tsc validator;
   - on failure, regenerate with the error fed back. Up to 3 attempts.
3. Progress events and then `result` (or a user-facing `error`) are written to the row.

Validation **fails open**: a validator error returns `skipped`, and the user is not blocked. A config that still fails after the last attempt is returned with `validation.status = 'failed'`, and the UI shows a warning. `agent_runs` keeps users' chat text, so `prune_agent_runs()` deletes rows after 1 day. The migration is `supabase/migrations/20261214000000_agent_runs.sql`.

Legacy, to be deleted once the new frontend is live: `generate-infrastructure` (the old synchronous generation, with its own copy of the prompts and knowledge code) and `validate-infrastructure`. Make changes in `agent/` only.

When the user clicks **Push to GitHub/GitLab** in the code preview panel (`CodePreviewPanel.tsx`), the frontend commits `sst.config.ts`, `package.json`, and `next.config.ts` patches **directly to the user's repo**. It uses the OAuth `session.provider_token`. `src/services/repoApi.ts` provides one interface over `githubApi.ts` and `gitlabApi.ts`.

### LLM provider
All LLM calls go through `agent/src/llm/openaiCompatible.ts`. It is a chat-completions client for any OpenAI-compatible API with JSON mode, a timeout, and retries on 429, 5xx and network errors. The default is Z.ai, model `glm-5.1`. The worker configures it from `LLM_API_KEY` (falls back to `ZAI_API_KEY`), `LLM_BASE_URL` and `LLM_MODEL`. The agent never reads env itself. The system prompts are in `agent/src/prompts/`. Repo signals come from the `analyze-repository` edge function: framework, AWS SDK imports, env vars, and DB libraries.

### Shared knowledge library (cross-tenant)
- After every job, the worker runs `agent.analyzeDeployment` fire-and-forget (`agent/src/librarian/`). It reads the config and logs, then creates or updates rows in `knowledge_articles` and `knowledge_entries` through `agent/src/repositories/knowledgeRepository.ts`.
- `agent/src/tools/knowledgeSearch.ts` pulls matching articles into the generation prompt by tag overlap. It fails open and returns `''` on any error.
- `deployments` rows are not permanent. The worker calls the `prune_deployments()` SQL function hourly, which deletes validate jobs after 1 day and failed deploys after 7 days, always keeping each user's latest deploy per repo. `knowledge_entries` keeps its own scrubbed log excerpt (`raw_signal`), and its `deployment_id` is set to NULL on delete. That NULL update is the only change the append-only trigger allows.
- `knowledge_articles` is shared across all customers. `agent/src/tools/scrub.ts` redacts ARNs, account IDs, repo URLs, emails, and IPs before the LLM sees the logs. ARNs must be matched before account IDs. `containsIdentifiers` also refuses to persist any article whose output still contains them. Keep both guards in place.
- The agent's repository and the legacy `generate-infrastructure/knowledge.ts` query PostgREST with raw `fetch` **on purpose**. In the agent this keeps it free of a supabase-js version coupled to the host's. In Deno, supabase-js's realtime/`ws` dependency breaks the edge runtime. Don't refactor either to supabase-js.

### Worker invariants (see comments in `worker/src/deploymentProcessor.ts`)
- `NODE_ENV` is stripped from the env passed to dependency installs. Fly sets `NODE_ENV=production`, which would make npm skip devDependencies. Without the `typescript` devDependency, `npx tsc` would fetch an unrelated npm package called "tsc" and every validate job would fail.
- The heap cap must be set as `--max-old-space-size` inside `NODE_OPTIONS` (currently 1024, inside a 2GB VM). `NODE_MAX_OLD_SPACE_SIZE` is not a real Node setting.
- If SST output reports a "concurrent update" lock, the worker runs `sst unlock` and retries.
- SIGTERM/SIGINT handlers signal the active `sst deploy` so it releases its state lock instead of leaving it stale.
- Workspaces live in `/tmp/deployments/<id>` and are deleted after each job. The knowledge analysis reads `sst.config.ts` before cleanup.

## Environment variables
- **Frontend:** none. The Supabase URL and anon key are hardcoded in the generated `src/integrations/supabase/client.ts`.
- **Edge functions:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, plus `ALLOW_PLATFORM_ACCOUNT_DEPLOYS` (temporary fallback) and `AWS_ROLE_TEMPLATE_URL` (S3 URL of the role template, for the quick-create link). `ZAI_API_KEY` is needed only by the legacy `generate-infrastructure`.
- **Worker (Fly secrets):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (the platform IAM user, used for `sts:AssumeRole`), `AWS_REGION`, `LLM_API_KEY` (or the older `ZAI_API_KEY`), `ALLOW_PLATFORM_ACCOUNT_DEPLOYS`. Optional: `LLM_BASE_URL`, `LLM_MODEL`, `GITHUB_TOKEN`, and `LAMINAR_PROJECT_API_KEY` (reserved; the Laminar adapter is a stub).

## Stale or generated files — trust the code
- `docs/diagrams/*.mmd` say the LLM is Gemini, and `.env.example` lists `OPENAI_API_KEY`. Both are outdated: the code uses Z.ai (`ZAI_API_KEY`). `worker/README.md` also omits `ZAI_API_KEY`. (`.claude/PROJECT_CONTEXT.md` and `.claude/PROJECT_PLAN.md` are kept current.)
- `README.md` is Lovable boilerplate. Pushes to this repo sync to the Lovable project.
- `src/integrations/supabase/client.ts` and `types.ts` are auto-generated, so don't hand-edit them. After a schema change, regenerate with `npx supabase gen types typescript --project-id yfezwmgsudmthpcjpbdn > /tmp/types.ts`, check the result, then copy it over `types.ts`. Writing straight into `types.ts` can leave CLI log lines at the top of the file, which once broke the type check.
- SQL migrations are in `supabase/migrations/`, including the knowledge-library tables and their seed data. They are applied by hand in the Supabase SQL editor, not with `supabase db push`, so a new migration file has no effect until someone runs it. `.gitignore` contains `*/migrations/`, so a **new** migration file is not committed unless added with `git add -f`.
- `src/components/ui/` is shadcn-generated.
- The TS config is loose (`strictNullChecks: false`, `noImplicitAny: false`), and the `@/` import alias maps to `src/`.
