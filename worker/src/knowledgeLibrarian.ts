import { SupabaseClient } from '@supabase/supabase-js';
import { scrubIdentifiers, containsIdentifiers } from './knowledgeScrub';
import { secrets } from './secrets';

const ZAI_URL = 'https://api.z.ai/api/paas/v4/chat/completions';

interface DeploymentForKnowledge {
  id: string;
  job_type: string | null;
}

type Outcome = 'completed' | 'failed';

// Cheap heuristic tagging from the SST config text itself — deployments
// don't store repo-analysis signals directly, but the generated config
// already names every construct it uses.
const CONSTRUCT_TAG_MAP: Record<string, string> = {
  'sst.aws.Bucket': 's3',
  'sst.aws.Nextjs': 'nextjs',
  'sst.aws.Postgres': 'postgres',
  'sst.aws.Dynamo': 'dynamodb',
  'sst.aws.Function': 'lambda',
  'sst.aws.Router': 'router',
  'sst.aws.StaticSite': 'static-site',
  'sst.aws.Queue': 'sqs',
  'sst.aws.Cron': 'cron',
};

function deriveTags(configText: string): string[] {
  const tags = new Set<string>();
  for (const [construct, tag] of Object.entries(CONSTRUCT_TAG_MAP)) {
    if (configText.includes(construct)) tags.add(tag);
  }
  return Array.from(tags);
}

async function callZai(apiKey: string, systemPrompt: string, userPrompt: string): Promise<any | null> {
  try {
    const response = await fetch(ZAI_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'glm-5.1',
        max_tokens: 1024,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!response.ok) return null;
    const data = await response.json() as any;
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch (error) {
    console.error('[knowledge-librarian] Z.ai call failed:', error);
    return null;
  }
}

// Fire-and-forget from deploymentProcessor.ts — never awaited into the
// critical path, and this function itself never throws, so a bad prompt
// response or a DB hiccup here can never affect the deploy/validate result
// already committed to the user.
export async function analyzeDeploymentForKnowledge(
  supabase: SupabaseClient,
  deployment: DeploymentForKnowledge,
  configText: string | null,
  logs: string | null,
  outcome: Outcome,
): Promise<void> {
  try {
    const apiKey = secrets.zaiApiKey;
    if (!apiKey || !logs) return; // fail open — no key configured or nothing to learn from

    const sourceType = outcome === 'failed'
      ? (deployment.job_type === 'validate' ? 'validate_failure' : 'deploy_failure')
      : 'deploy_success';

    // Layer 1 of anonymization: scrub before the LLM ever sees it.
    const { text: scrubbedLogs } = scrubIdentifiers(logs.slice(-4000));
    const tags = configText ? deriveTags(configText) : [];

    // Step 1: extraction — generalizable lesson, or one-off noise?
    const extraction = await callZai(
      apiKey,
      'You review infrastructure deployment outcomes for a SaaS that generates AWS/SST configs. Given a deployment\'s log excerpt, decide whether it contains a GENERALIZABLE lesson (something that would help future deployments for OTHER users/repos — e.g. an AWS account-level quirk, a common SST construct mistake, a permission pattern) versus a ONE-OFF issue specific to this single repo (typos, a missing env var specific to this user, etc). Most deployments are one-off noise — be conservative. Respond with JSON only: {"generalizable": boolean, "candidate_lesson": string (empty if not generalizable), "reasoning": string}',
      `Outcome: ${outcome}\nLog excerpt:\n${scrubbedLogs}`,
    );

    if (!extraction) return;

    if (!extraction.generalizable) {
      await supabase.from('knowledge_entries').insert({
        article_id: null,
        source_type: sourceType,
        deployment_id: deployment.id,
        raw_signal: scrubbedLogs.slice(0, 2000),
        action: 'rejected',
        librarian_reasoning: extraction.reasoning || null,
      });
      return;
    }

    // Step 2: merge decision — find near matches, decide create/update/corroborate.
    let existingArticles: any[] = [];
    if (tags.length > 0) {
      const { data } = await supabase
        .from('knowledge_articles')
        .select('id, slug, title, body, topic_tags, framework_tags, confidence')
        .eq('status', 'active')
        .or(`topic_tags.ov.{${tags.join(',')}},framework_tags.ov.{${tags.join(',')}}`)
        .limit(3);
      existingArticles = data || [];
    }

    const merge = await callZai(
      apiKey,
      'You maintain a shared knowledge library of generalized infrastructure lessons. Given a new candidate lesson and up to 3 potentially related existing articles, decide exactly one action: "create_article" (no existing article covers this), "update_article" (an existing article is close but this adds/refines it — provide the full revised body), or "corroborate" (an existing article already says this — no body change needed). Write the article body GENERICALLY — never mention specific repo names, account IDs, usernames, or URLs; describe the pattern/lesson only. Respond with JSON only: {"action": "create_article"|"update_article"|"corroborate", "article_id": string|null, "slug": string, "title": string, "body": string, "topic_tags": string[], "framework_tags": string[]}',
      `Candidate lesson: ${extraction.candidate_lesson}\n\nDetected tags: ${tags.join(', ') || 'none'}\n\nExisting related articles:\n${JSON.stringify(existingArticles, null, 2)}`,
    );

    if (!merge || !merge.action) return;

    if (merge.action === 'corroborate' && merge.article_id) {
      const article = existingArticles.find((a) => a.id === merge.article_id);
      await supabase.from('knowledge_articles')
        .update({ confidence: (article?.confidence ?? 1) + 1 })
        .eq('id', merge.article_id);
      await supabase.from('knowledge_entries').insert({
        article_id: merge.article_id,
        source_type: sourceType,
        deployment_id: deployment.id,
        raw_signal: scrubbedLogs.slice(0, 2000),
        action: 'corroborated',
        librarian_reasoning: extraction.reasoning || null,
      });
      return;
    }

    if (merge.action === 'update_article' && merge.article_id && merge.body) {
      // Layer 2 of anonymization: scrub the librarian's own output before persisting.
      if (containsIdentifiers(merge.body)) {
        console.warn('[knowledge-librarian] Refusing to persist article update — output still contains identifiers');
        return;
      }
      await supabase.from('knowledge_articles')
        .update({ body: merge.body, updated_at: new Date().toISOString() })
        .eq('id', merge.article_id);
      await supabase.from('knowledge_entries').insert({
        article_id: merge.article_id,
        source_type: sourceType,
        deployment_id: deployment.id,
        raw_signal: scrubbedLogs.slice(0, 2000),
        action: 'updated_article',
        librarian_reasoning: extraction.reasoning || null,
      });
      return;
    }

    if (merge.action === 'create_article' && merge.slug && merge.title && merge.body) {
      if (containsIdentifiers(merge.body)) {
        console.warn('[knowledge-librarian] Refusing to persist new article — output still contains identifiers');
        return;
      }
      // Guard against sprawl: don't create a 4th article for a tag combo that already has 3.
      if (existingArticles.length >= 3) {
        console.warn('[knowledge-librarian] 3+ existing articles for this tag combination — skipping create, needs consolidation instead');
        return;
      }
      const { data: newArticle } = await supabase.from('knowledge_articles').insert({
        slug: merge.slug,
        title: merge.title,
        body: merge.body,
        topic_tags: merge.topic_tags || [],
        framework_tags: merge.framework_tags || tags,
      }).select().single();

      if (newArticle) {
        await supabase.from('knowledge_entries').insert({
          article_id: newArticle.id,
          source_type: sourceType,
          deployment_id: deployment.id,
          raw_signal: scrubbedLogs.slice(0, 2000),
          action: 'created_article',
          librarian_reasoning: extraction.reasoning || null,
        });
      }
    }
  } catch (error) {
    console.error('[knowledge-librarian] Unexpected error, skipping:', error);
  }
}
