// Public facade of the agent. Hosts (the worker, the evals runner) import
// from here only; everything else in src/ is internal.

import { resolveAgentConfig, type AgentConfig, type AgentConfigInput } from './config';
import { runGeneration as runGenerationLoop, type RunGenerationOptions } from './generation/runGeneration';
import { analyzeDeployment as analyzeDeploymentImpl } from './librarian/analyzeDeployment';
import type { LlmClient } from './llm/client';
import { createOpenAiCompatibleClient } from './llm/openaiCompatible';
import type { KnowledgeRepository } from './repositories/knowledgeRepository';
import { noopTelemetry } from './telemetry/noop';
import type { Telemetry } from './telemetry/telemetry';
import { buildKnowledgeContext, deriveTagsFromRepoAnalysis, deriveTagsFromUserMessage } from './tools/knowledgeSearch';
import type { DeploymentForAnalysis, GenerationRequest, GenerationRunResult, Logger } from './types';

export interface AgentDependencies {
  // Shared knowledge library. Without it, generation runs without lessons
  // and analyzeDeployment does nothing.
  knowledge?: KnowledgeRepository;
  telemetry?: Telemetry;
  logger?: Logger;
  // Defaults to the OpenAI-compatible client built from config.llm.
  llm?: LlmClient;
}

export interface Agent {
  readonly config: AgentConfig;
  // Generates an sst.config.ts for the request and self-corrects it against
  // the static checks and options.validator. Rejects only when the model is
  // unreachable or no attempt produced a usable config at all
  // (GenerationFailedError); a config that still fails its checks after
  // the last attempt comes back with validation.status 'failed'.
  runGeneration(request: GenerationRequest, options?: RunGenerationOptions): Promise<GenerationRunResult>;
  // Learns from a finished job into the shared knowledge library.
  // Never rejects; meant to be called fire-and-forget.
  analyzeDeployment(deployment: DeploymentForAnalysis): Promise<void>;
}

export function createAgent(configInput: AgentConfigInput, deps: AgentDependencies = {}): Agent {
  const config = resolveAgentConfig(configInput);
  const telemetry = deps.telemetry ?? noopTelemetry;
  const logger = deps.logger ?? console;
  const llm = deps.llm ?? createOpenAiCompatibleClient(config.llm, { telemetry });
  const { knowledge } = deps;

  return {
    config,

    async runGeneration(request, options = {}) {
      // Best-effort: pull relevant lessons from the knowledge library. Tags
      // from the repo alone are blind to what is asked this turn, so the
      // live message contributes too.
      const tags = Array.from(new Set([
        ...deriveTagsFromRepoAnalysis(request.repoAnalysis),
        ...deriveTagsFromUserMessage(request.userMessage),
      ]));
      const knowledgeContext = await buildKnowledgeContext(knowledge, tags, logger);

      return runGenerationLoop({ config, llm, telemetry, logger }, { request, knowledgeContext }, options);
    },

    async analyzeDeployment(deployment) {
      if (!knowledge) return;
      await analyzeDeploymentImpl({ config, llm, knowledge, telemetry, logger }, deployment);
    },
  };
}

export type { AgentConfig, AgentConfigInput, LlmConfig } from './config';
export { DEFAULT_MODEL, ZAI_BASE_URL } from './config';
export type { RunGenerationOptions } from './generation/runGeneration';
export { GenerationFailedError } from './generation/runGeneration';
export type { LlmClient, LlmCompletion, LlmJsonRequest, LlmMessage } from './llm/client';
export { LlmEmptyResponseError, LlmError } from './llm/errors';
export type { KnowledgeArticle, KnowledgeRepository } from './repositories/knowledgeRepository';
export { PostgrestKnowledgeRepository } from './repositories/knowledgeRepository';
export { createConsoleTelemetry } from './telemetry/console';
export { createLaminarTelemetry, type LaminarTelemetryOptions } from './telemetry/laminar';
export { noopTelemetry } from './telemetry/noop';
export type { Attributes, Span, Telemetry } from './telemetry/telemetry';
export { findStaticViolations } from './tools/staticChecks';
export type { ConfigValidator, ValidatorContext, ValidatorSession } from './tools/validator';
export type * from './types';
