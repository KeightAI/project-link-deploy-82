import type { AgentConfig } from '../config';
import type { LlmClient } from '../llm/client';
import {
  EXTRACTION_SYSTEM_PROMPT,
  MERGE_SYSTEM_PROMPT,
  extractionUserPrompt,
  mergeUserPrompt,
} from '../prompts/librarian';
import type { KnowledgeArticle, KnowledgeRepository, KnowledgeSourceType } from '../repositories/knowledgeRepository';
import type { Telemetry } from '../telemetry/telemetry';
import { containsIdentifiers, scrubIdentifiers } from '../tools/scrub';
import type { DeploymentForAnalysis, Logger } from '../types';
import { deriveConfigTags } from './deriveConfigTags';

// Turns a finished deployment or validation into shared knowledge: decide
// whether its logs hold a generalizable lesson, then create, update or
// corroborate an article. Moved from worker/src/knowledgeLibrarian.ts.

const LOG_TAIL_CHARS = 4000;
const RAW_SIGNAL_CHARS = 2000;
// Don't create a 4th article for a tag combination that already has 3;
// that needs consolidation instead.
const MAX_RELATED_ARTICLES = 3;

interface Extraction {
  generalizable: boolean;
  candidateLesson: string;
  reasoning: string | null;
}

type MergeDecision =
  | { action: 'corroborate'; articleId: string }
  | { action: 'update_article'; articleId: string; body: string }
  | { action: 'create_article'; slug: string; title: string; body: string; topicTags: string[]; frameworkTags: string[] };

export interface AnalyzeDeploymentDeps {
  config: AgentConfig;
  llm: LlmClient;
  knowledge: KnowledgeRepository;
  telemetry: Telemetry;
  logger: Logger;
}

// Never throws: it runs fire-and-forget after a job, and a bad model answer
// or a DB hiccup must not affect the result already given to the user.
export async function analyzeDeployment(deps: AnalyzeDeploymentDeps, deployment: DeploymentForAnalysis): Promise<void> {
  try {
    await deps.telemetry.span('agent.analyze_deployment', {}, () => analyze(deps, deployment));
  } catch (error) {
    deps.logger.error('[knowledge-librarian] Unexpected error, skipping:', error);
  }
}

async function analyze(deps: AnalyzeDeploymentDeps, deployment: DeploymentForAnalysis): Promise<void> {
  const { knowledge, logger } = deps;
  if (!deployment.logs) return; // nothing to learn from

  const sourceType: KnowledgeSourceType = deployment.outcome === 'failed'
    ? (deployment.jobType === 'validate' ? 'validate_failure' : 'deploy_failure')
    : 'deploy_success';

  // Layer 1 of anonymization: scrub before the model ever sees the logs.
  const { text: scrubbedLogs } = scrubIdentifiers(deployment.logs.slice(-LOG_TAIL_CHARS));
  const rawSignal = scrubbedLogs.slice(0, RAW_SIGNAL_CHARS);
  const tags = deployment.configText ? deriveConfigTags(deployment.configText) : [];
  const entryBase = { sourceType, deploymentId: deployment.id, rawSignal };

  // Step 1: extraction — generalizable lesson, or one-off noise?
  const extraction = parseExtraction(await callJson(deps, 'librarian_extract', EXTRACTION_SYSTEM_PROMPT,
    extractionUserPrompt(deployment.outcome, scrubbedLogs)));
  if (!extraction) return;

  if (!extraction.generalizable) {
    await knowledge.recordEntry({ ...entryBase, articleId: null, action: 'rejected', librarianReasoning: extraction.reasoning });
    return;
  }

  // Step 2: merge decision against near matches.
  const related = tags.length > 0 ? await knowledge.findActiveArticles(tags, MAX_RELATED_ARTICLES) : [];
  const decision = parseMergeDecision(await callJson(deps, 'librarian_merge', MERGE_SYSTEM_PROMPT,
    mergeUserPrompt(extraction.candidateLesson, tags, related.map(toPromptRow))), tags);
  if (!decision) return;

  switch (decision.action) {
    case 'corroborate': {
      const article = related.find((a) => a.id === decision.articleId);
      await knowledge.setConfidence(decision.articleId, (article?.confidence ?? 1) + 1);
      await knowledge.recordEntry({ ...entryBase, articleId: decision.articleId, action: 'corroborated', librarianReasoning: extraction.reasoning });
      return;
    }
    case 'update_article': {
      // Layer 2 of anonymization: check the model's own output before persisting.
      if (containsIdentifiers(decision.body)) {
        logger.warn('[knowledge-librarian] Refusing to persist article update — output still contains identifiers');
        return;
      }
      await knowledge.updateBody(decision.articleId, decision.body);
      await knowledge.recordEntry({ ...entryBase, articleId: decision.articleId, action: 'updated_article', librarianReasoning: extraction.reasoning });
      return;
    }
    case 'create_article': {
      if (containsIdentifiers(decision.body)) {
        logger.warn('[knowledge-librarian] Refusing to persist new article — output still contains identifiers');
        return;
      }
      if (related.length >= MAX_RELATED_ARTICLES) {
        logger.warn('[knowledge-librarian] 3+ existing articles for this tag combination — skipping create, needs consolidation instead');
        return;
      }
      const article = await knowledge.create({
        slug: decision.slug,
        title: decision.title,
        body: decision.body,
        topicTags: decision.topicTags,
        frameworkTags: decision.frameworkTags,
      });
      await knowledge.recordEntry({ ...entryBase, articleId: article.id, action: 'created_article', librarianReasoning: extraction.reasoning });
      return;
    }
  }
}

// Returns null instead of throwing: a failed or garbled librarian call just
// means this deployment teaches nothing.
async function callJson(deps: AnalyzeDeploymentDeps, operation: string, system: string, user: string): Promise<Record<string, unknown> | null> {
  try {
    const completion = await deps.llm.completeJson({
      operation,
      maxTokens: deps.config.librarian.maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    });
    const parsed: unknown = JSON.parse(completion.content);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch (error) {
    deps.logger.error(`[knowledge-librarian] ${operation} call failed:`, error);
    return null;
  }
}

function parseExtraction(raw: Record<string, unknown> | null): Extraction | null {
  if (!raw) return null;
  return {
    generalizable: raw.generalizable === true,
    candidateLesson: typeof raw.candidate_lesson === 'string' ? raw.candidate_lesson : '',
    reasoning: typeof raw.reasoning === 'string' && raw.reasoning ? raw.reasoning : null,
  };
}

function parseMergeDecision(raw: Record<string, unknown> | null, detectedTags: string[]): MergeDecision | null {
  if (!raw) return null;
  const str = (key: string) => (typeof raw[key] === 'string' ? raw[key] as string : '');
  const strings = (key: string) => (Array.isArray(raw[key]) ? (raw[key] as unknown[]).filter((t): t is string => typeof t === 'string') : []);

  const articleId = str('article_id');
  switch (raw.action) {
    case 'corroborate':
      return articleId ? { action: 'corroborate', articleId } : null;
    case 'update_article':
      return articleId && str('body') ? { action: 'update_article', articleId, body: str('body') } : null;
    case 'create_article': {
      if (!str('slug') || !str('title') || !str('body')) return null;
      return {
        action: 'create_article',
        slug: str('slug'),
        title: str('title'),
        body: str('body'),
        topicTags: strings('topic_tags'),
        // Detected tags only when the model left the field out entirely.
        frameworkTags: Array.isArray(raw.framework_tags) ? strings('framework_tags') : detectedTags,
      };
    }
    default:
      return null;
  }
}

// The row shape the merge prompt has always shown the model.
function toPromptRow(article: KnowledgeArticle) {
  return {
    id: article.id,
    slug: article.slug,
    title: article.title,
    body: article.body,
    topic_tags: article.topicTags,
    framework_tags: article.frameworkTags,
    confidence: article.confidence,
  };
}
