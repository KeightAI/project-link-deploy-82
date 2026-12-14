import type { LlmClient, LlmMessage } from '../llm/client';
import { getSystemPrompt } from '../prompts/generation';
import { buildRepoContext } from '../prompts/repoContext';
import type { GeneratedInfrastructure, GenerationRequest } from '../types';
import { parseGenerationResponse } from './parseResponse';

// The validator's error is cut to this length before it goes back to the
// model: tsc output for a broken config can be long, and the tail adds noise.
const MAX_ERROR_CHARS_IN_PROMPT = 4000;

export interface PreviousAttempt {
  sstConfig: string;
  validationError: string;
}

// The parts of a turn that do not change between attempts.
export interface GenerationContext {
  request: GenerationRequest;
  knowledgeContext: string;
}

// The chat messages for one model call. Same rules as the former edge
// function: only user/assistant turns from history; without history, a
// single user message prefixed with the selected services.
export function buildMessages(context: GenerationContext, previousAttempt?: PreviousAttempt): LlmMessage[] {
  const { request, knowledgeContext } = context;
  const history = request.conversationHistory.filter((m) => m.role === 'user' || m.role === 'assistant');

  const systemPrompt = getSystemPrompt({
    repoContext: buildRepoContext(request.repo, request.repoAnalysis),
    knowledgeContext,
    isFirstMessage: history.length <= 1,
  });

  const messages: LlmMessage[] = [{ role: 'system', content: systemPrompt }];

  if (history.length > 0) {
    messages.push(...history.map((m) => ({ role: m.role, content: m.content })));
  } else {
    const services = request.selectedServices ?? [];
    messages.push({
      role: 'user',
      content: services.length > 0
        ? `Selected AWS Services: ${services.join(', ')}\n\n${request.userMessage}`
        : request.userMessage,
    });
  }

  // Self-correction turn: show the model its own failed config and the exact
  // error, and ask it to fix it rather than regenerate from scratch.
  if (previousAttempt) {
    messages.push(
      { role: 'assistant', content: JSON.stringify({ sstConfig: previousAttempt.sstConfig }) },
      {
        role: 'user',
        content: `That configuration failed type-checking with the following error. Fix the mistake and return the corrected JSON response in the same required format — do not change anything unrelated to the error.\n\nERROR:\n${previousAttempt.validationError.slice(0, MAX_ERROR_CHARS_IN_PROMPT)}`,
      },
    );
  }

  return messages;
}

export async function generateConfig(
  llm: LlmClient,
  context: GenerationContext,
  options: { maxTokens: number; previousAttempt?: PreviousAttempt; signal?: AbortSignal },
): Promise<GeneratedInfrastructure> {
  const completion = await llm.completeJson({
    operation: 'generate_config',
    messages: buildMessages(context, options.previousAttempt),
    maxTokens: options.maxTokens,
    signal: options.signal,
  });
  return parseGenerationResponse(completion.content);
}
