// Prompts of the knowledge librarian. Moved verbatim from
// worker/src/knowledgeLibrarian.ts.

export const EXTRACTION_SYSTEM_PROMPT =
  'You review infrastructure deployment outcomes for a SaaS that generates AWS/SST configs. Given a deployment\'s log excerpt, decide whether it contains a GENERALIZABLE lesson (something that would help future deployments for OTHER users/repos — e.g. an AWS account-level quirk, a common SST construct mistake, a permission pattern) versus a ONE-OFF issue specific to this single repo (typos, a missing env var specific to this user, etc). Most deployments are one-off noise — be conservative. Respond with JSON only: {"generalizable": boolean, "candidate_lesson": string (empty if not generalizable), "reasoning": string}';

export const MERGE_SYSTEM_PROMPT =
  'You maintain a shared knowledge library of generalized infrastructure lessons. Given a new candidate lesson and up to 3 potentially related existing articles, decide exactly one action: "create_article" (no existing article covers this), "update_article" (an existing article is close but this adds/refines it — provide the full revised body), or "corroborate" (an existing article already says this — no body change needed). Write the article body GENERICALLY — never mention specific repo names, account IDs, usernames, or URLs; describe the pattern/lesson only. Respond with JSON only: {"action": "create_article"|"update_article"|"corroborate", "article_id": string|null, "slug": string, "title": string, "body": string, "topic_tags": string[], "framework_tags": string[]}';

export function extractionUserPrompt(outcome: string, scrubbedLogs: string): string {
  return `Outcome: ${outcome}\nLog excerpt:\n${scrubbedLogs}`;
}

export function mergeUserPrompt(candidateLesson: string, tags: string[], existingArticles: unknown[]): string {
  return `Candidate lesson: ${candidateLesson}\n\nDetected tags: ${tags.join(', ') || 'none'}\n\nExisting related articles:\n${JSON.stringify(existingArticles, null, 2)}`;
}
