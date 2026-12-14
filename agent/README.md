# @keight/agent

The Keight AI infrastructure agent. It does two jobs:

- **Generation.** It turns a chat turn plus repo signals into an `sst.config.ts` (SST v3), then checks and fixes it: generate → static checks → validator (tsc) → fix, up to 3 rounds.
- **Knowledge librarian.** It learns from finished deploy and validate jobs and updates the shared knowledge library (`knowledge_articles`).

It is a library, not a service. The worker (`../worker`) runs it. The frontend reaches it through the `start-agent-run` edge function and the `agent_runs` table:

```
wizard ── start-agent-run (edge fn) ──► agent_runs: pending
   ▲                                         │
   └──── polls progress / result ◄── worker: agent.runGeneration(...)
                                              ├─ LLM (OpenAI-compatible, Z.ai by default)
                                              ├─ tools: static checks, knowledge search
                                              └─ ConfigValidator ◄── worker adapter: 'validate' job (tsc)
```

## Facade

Import from the package root only (`src/index.ts`). Everything else is internal.

```ts
import { createAgent, PostgrestKnowledgeRepository, createConsoleTelemetry } from '@keight/agent';

const agent = createAgent(
  { llm: { apiKey, baseUrl, model } },            // AgentConfigInput: everything optional except apiKey
  { knowledge, telemetry, logger, llm },          // all optional
);

const result = await agent.runGeneration(request, { validator, onProgress, signal, runId });
await agent.analyzeDeployment({ id, jobType, configText, logs, outcome }); // never rejects
```

- `runGeneration` resolves with the config, the guide, the packages and `validation: { status: 'passed' | 'failed' | 'skipped', attempts, lastError? }`, plus the history of each attempt.
  - It rejects only when the model is unreachable after HTTP retries (`LlmError`), or when no attempt produced a parseable answer (`GenerationFailedError`).
  - A config that still fails after the last attempt comes back as `failed`. It is not thrown.
  - Validation fails open: when the validator is missing or broken, the result is `skipped`.
- `onProgress` receives structured `RunProgressEvent`s (`generating`, `checking`, `waiting_for_capacity`, `check_failed`). Wording them for people is the UI's job.

### Rules
- **The agent never reads `process.env`.** The host passes in config and secrets. This keeps the worker's rule that secrets live only in `worker/src/secrets.ts` and are removed from the env that child processes inherit.
- **The agent knows nothing about job tables.** Persisting runs, progress and results is the host's job. The agent reaches the database only through the `KnowledgeRepository` interface.
- **Prompts are behaviour.** `src/prompts/` was moved over verbatim. Change it only together with an eval run before and after.

## Layout

| Path | What |
|---|---|
| `src/index.ts` | Facade: `createAgent`, public types |
| `src/types.ts` | Public contracts (request, result, progress events) |
| `src/config.ts` | Config and defaults (model `glm-5.1`, 8192 tokens, 3 attempts, 180 s timeout, 2 HTTP retries) |
| `src/llm/` | `LlmClient` interface plus an OpenAI-compatible fetch client: timeout, retries on 429/5xx/network with backoff and jitter, `Retry-After` |
| `src/prompts/` | System prompts (generation, repo context, librarian) |
| `src/generation/` | One model turn, response parsing, the self-correct loop |
| `src/librarian/` | Knowledge extraction and merge |
| `src/tools/` | Static checks, knowledge search and tags, identifier scrubbing, the `ConfigValidator` port |
| `src/repositories/` | `KnowledgeRepository` plus a PostgREST (plain fetch) implementation |
| `src/telemetry/` | `Telemetry` interface, noop and console implementations, Laminar stub |
| `evals/` | Eval scenarios, evaluators, runner, reporters |

## Commands

```sh
npm install
npm run typecheck   # src + evals
npm test            # unit tests (node:test via tsx), no network
npm run build       # dist/, consumed by the worker
npm run eval        # real model calls, see below
```

## Evals

The evals measure generation quality on fixed scenarios (the `first-step` sprint item). Each run calls the real model and costs about $0.02–0.05 per scenario.

```sh
LLM_API_KEY=... npm run eval                       # all scenarios (ZAI_API_KEY also works)
npm run eval -- --scenario s3-upload --trace       # one scenario, print spans
LLM_BASE_URL=https://api.openai.com/v1 LLM_MODEL=... npm run eval   # another provider
```

- **Scenarios** are in `evals/scenarios/`, one file each, listed in `evals/scenarios/index.ts`. A scenario is a `GenerationRequest` plus `expect.mustInclude` / `mustNotInclude`.
- **Evaluators** are in `evals/checks.ts`. Each one scores a run from 0 to 1: `pass_at_1`, `passed_after_retries`, `v2_free` (1 − share of attempts rejected for SST v2 syntax), `final_static_clean` and `expectations`.
- **Results.** A table goes to stdout and the full JSON, configs included, to `evals/results/` (gitignored).
- **Validation in evals is static-only for now.** A tsc validator over a local workspace is a follow-up of `first-step`.

The runner has the shape of Laminar Evaluations (data → executor → named evaluators). `--reporter laminar` is a stub for now; see `evals/reporters/laminar.ts`.

## Telemetry

`Telemetry` is a small span API with OpenTelemetry GenAI attribute names (`gen_ai.request.model`, `gen_ai.usage.*_tokens`, ...) and our own `agent.*` keys. Spans emitted:

- `agent.run_generation`
- `agent.attempt`
- `llm.<operation>`, one per model call, with HTTP retries as events
- `agent.analyze_deployment`

The worker uses the console implementation, which prints one JSON line per span. **Laminar** (`src/telemetry/laminar.ts`) is a stub with step-by-step wiring notes. `LAMINAR_PROJECT_API_KEY` is already captured in `worker/src/secrets.ts`.

`capturePayloads` is `false` everywhere: prompts, chat text and generated code are personal data (GDPR) and are never attached to spans unless a deployment opts in explicitly.
