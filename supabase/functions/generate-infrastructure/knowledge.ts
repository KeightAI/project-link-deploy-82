// Best-effort retrieval from the shared knowledge library, built the same
// way repoContext is (plain tag matching against repo-analysis signals —
// no embeddings/pgvector yet, that's a later upgrade). Never throws — a
// missing table, an RLS misconfiguration, or a transient DB error must
// never break generation itself.
//
// Calls PostgREST directly via fetch rather than the supabase-js client —
// supabase-js pulls in its realtime/websocket subsystem (the `ws` package)
// even for a plain one-shot SELECT, and that subsystem doesn't resolve
// cleanly in this Deno edge runtime (TypeError: Cannot destructure
// property 'URL' of 'p(...)' as it is null, inside ws.mjs, plus
// unresolved `node:url`/`bufferutil`/`utf-8-validate` modules). None of
// that is needed here, so avoid the dependency entirely.
export async function buildKnowledgeContext(tags: string[]): Promise<string> {
  if (tags.length === 0) return '';

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const tagList = tags.join(',');

    const params = new URLSearchParams({
      select: 'title,body',
      status: 'eq.active',
      or: `(topic_tags.ov.{${tagList}},framework_tags.ov.{${tagList}})`,
      order: 'confidence.desc',
      limit: '5',
    });

    const response = await fetch(`${supabaseUrl}/rest/v1/knowledge_articles?${params.toString()}`, {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    });

    if (!response.ok) return '';

    const data: { title: string; body: string }[] = await response.json();
    if (!data || data.length === 0) return '';

    const entries = data.map((article) => `- ${article.title}: ${article.body}`);

    return `\n\nKNOWN LESSONS FROM PAST DEPLOYMENTS (advisory — may not apply to every repo, use judgment):\n${entries.join('\n')}`;
  } catch (error) {
    console.error('Knowledge library retrieval failed, continuing without it:', error);
    return '';
  }
}

// Derives tags from repo-analysis signals (framework, detected AWS SDK
// usage, DB libraries) rather than an existing config, since at generation
// time there's no config yet — this is what determines which lessons are
// worth surfacing before the AI writes anything.
export function deriveTagsFromRepoAnalysis(repoAnalysis: any): string[] {
  const tags = new Set<string>();
  if (!repoAnalysis) return [];

  // Strip non-alphanumerics so upstream formatting variance ("Next.js",
  // "next-js", "NextJS") all normalize to the same tag ("nextjs") that
  // seeded knowledge_articles.framework_tags use — otherwise a repo with
  // no other matching topic tags gets zero knowledge matches, silently.
  if (repoAnalysis.framework) {
    tags.add(String(repoAnalysis.framework).toLowerCase().replace(/[^a-z0-9]/g, ''));
  }

  if (Array.isArray(repoAnalysis.awsSdkUsage)) {
    for (const usage of repoAnalysis.awsSdkUsage) {
      const lower = String(usage).toLowerCase();
      if (lower.includes('s3')) tags.add('s3');
      if (lower.includes('dynamodb')) tags.add('dynamodb');
      if (lower.includes('sqs')) tags.add('sqs');
      if (lower.includes('ses')) tags.add('ses');
      if (lower.includes('lambda')) tags.add('lambda');
    }
  }

  if (Array.isArray(repoAnalysis.dbLibraries) && repoAnalysis.dbLibraries.length > 0) {
    tags.add('postgres');
    tags.add('dynamodb');
  }

  return Array.from(tags);
}

// Derives tags from the user's current chat message, not just static repo
// signals. deriveTagsFromRepoAnalysis alone is blind to what's actually
// being asked for this turn — a repo with no AWS usage yet always derives
// the same thin tag set (e.g. just the framework), so a follow-up like
// "add a database instead" would otherwise never pull DB-tagged articles
// into context, no matter how many times the user asks. Plain keyword
// matching, same spirit as the repo-analysis tagging above — not NLP,
// just enough to stop retrieval being frozen on the repo's existing code.
const INTENT_KEYWORDS: Array<{ tags: string[]; keywords: string[] }> = [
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

export function deriveTagsFromUserMessage(message: string | undefined | null): string[] {
  const tags = new Set<string>();
  if (!message) return [];

  const lower = message.toLowerCase();
  for (const { tags: mappedTags, keywords } of INTENT_KEYWORDS) {
    if (keywords.some((keyword) => lower.includes(keyword))) {
      mappedTags.forEach((tag) => tags.add(tag));
    }
  }

  return Array.from(tags);
}
