import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.9';

// Best-effort retrieval from the shared knowledge library, built the same
// way repoContext is (plain tag matching against repo-analysis signals —
// no embeddings/pgvector yet, that's a later upgrade). Never throws — a
// missing table, an RLS misconfiguration, or a transient DB error must
// never break generation itself.
export async function buildKnowledgeContext(tags: string[]): Promise<string> {
  if (tags.length === 0) return '';

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const tagList = tags.join(',');
    const { data, error } = await supabase
      .from('knowledge_articles')
      .select('title, body')
      .eq('status', 'active')
      .or(`topic_tags.ov.{${tagList}},framework_tags.ov.{${tagList}}`)
      .order('confidence', { ascending: false })
      .limit(5);

    if (error || !data || data.length === 0) return '';

    const entries = data.map((article: { title: string; body: string }) =>
      `- ${article.title}: ${article.body}`
    );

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

  if (repoAnalysis.framework) tags.add(String(repoAnalysis.framework).toLowerCase());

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
