import type { KnowledgeArticle, KnowledgeRepository } from '../repositories/knowledgeRepository';
import type { Logger, RepoAnalysis } from '../types';

// Retrieval from the shared knowledge library for the generation prompt.
// Plain tag matching against repo-analysis signals and the current message —
// no embeddings yet. Moved from generate-infrastructure/knowledge.ts.

const MAX_ARTICLES_IN_PROMPT = 5;

// Never throws: a missing table, an RLS misconfiguration or a transient DB
// error must not break generation. Returns '' when there is nothing to add.
export async function buildKnowledgeContext(
  repository: KnowledgeRepository | undefined,
  tags: string[],
  logger: Logger,
): Promise<string> {
  if (!repository || tags.length === 0) return '';

  let articles: KnowledgeArticle[];
  try {
    articles = await repository.findActiveArticles(tags, MAX_ARTICLES_IN_PROMPT);
  } catch (error) {
    logger.error('Knowledge library retrieval failed, continuing without it:', error);
    return '';
  }
  if (articles.length === 0) return '';

  const entries = articles.map((article) => `- ${article.title}: ${article.body}`);
  return `\n\nKNOWN LESSONS FROM PAST DEPLOYMENTS (advisory — may not apply to every repo, use judgment):\n${entries.join('\n')}`;
}

// Tags from repo-analysis signals (framework, detected AWS SDK usage, DB
// libraries) rather than an existing config: at generation time there is
// no config yet.
export function deriveTagsFromRepoAnalysis(analysis: RepoAnalysis | null | undefined): string[] {
  if (!analysis) return [];
  const tags = new Set<string>();

  // Strip non-alphanumerics so "Next.js", "next-js" and "NextJS" all become
  // "nextjs", the form knowledge_articles.framework_tags use. Otherwise a
  // repo with no other matching topic tags silently gets zero matches.
  if (analysis.framework) {
    tags.add(String(analysis.framework).toLowerCase().replace(/[^a-z0-9]/g, ''));
  }

  for (const usage of analysis.awsSdkUsage ?? []) {
    const lower = String(usage).toLowerCase();
    if (lower.includes('s3')) tags.add('s3');
    if (lower.includes('dynamodb')) tags.add('dynamodb');
    if (lower.includes('sqs')) tags.add('sqs');
    if (lower.includes('ses')) tags.add('ses');
    if (lower.includes('lambda')) tags.add('lambda');
  }

  if (analysis.dbLibraries && analysis.dbLibraries.length > 0) {
    tags.add('postgres');
    tags.add('dynamodb');
  }

  return Array.from(tags);
}

// Tags from the current chat message. Repo signals alone are blind to what
// is asked this turn: a repo with no AWS usage yet always derives the same
// thin tag set, so "add a database instead" would never pull DB articles.
// Plain keyword matching, not NLP.
const INTENT_KEYWORDS: { tags: string[]; keywords: string[] }[] = [
  { tags: ['postgres'], keywords: ['postgres', 'postgresql'] },
  { tags: ['dynamodb'], keywords: ['dynamodb', 'dynamo'] },
  { tags: ['sqs', 'queue'], keywords: ['queue', 'sqs'] },
  { tags: ['ses', 'email'], keywords: ['email', 'ses', 'mail'] },
  { tags: ['lambda'], keywords: ['lambda', 'function'] },
  { tags: ['s3', 'bucket'], keywords: ['bucket', 's3', 'storage', 'upload'] },
  { tags: ['cognito', 'auth'], keywords: ['auth', 'authentication', 'cognito', 'login', 'sign in', 'signin'] },
  { tags: ['static'], keywords: ['static site', 'static website'] },
  { tags: ['container', 'fargate'], keywords: ['container', 'docker', 'fargate', 'ecs'] },
];

export function deriveTagsFromUserMessage(message: string | null | undefined): string[] {
  if (!message) return [];
  const lower = message.toLowerCase();
  const tags = new Set<string>();
  for (const { tags: mapped, keywords } of INTENT_KEYWORDS) {
    if (keywords.some((keyword) => lower.includes(keyword))) {
      mapped.forEach((tag) => tags.add(tag));
    }
  }
  return Array.from(tags);
}
