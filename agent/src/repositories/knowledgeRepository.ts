// Data access for the shared knowledge library (knowledge_articles,
// knowledge_entries). The agent depends on the interface; the PostgREST
// implementation below talks to Supabase over plain fetch, so the agent
// carries no supabase-js dependency (and no version clash with the host's).
//
// knowledge_articles is shared across all customers. Whatever is written
// here must already have passed the scrub guards in tools/scrub.ts.

export interface KnowledgeArticle {
  id: string;
  slug: string;
  title: string;
  body: string;
  topicTags: string[];
  frameworkTags: string[];
  confidence: number;
}

export interface NewKnowledgeArticle {
  slug: string;
  title: string;
  body: string;
  topicTags: string[];
  frameworkTags: string[];
}

export type KnowledgeSourceType = 'deploy_success' | 'deploy_failure' | 'validate_failure';
export type KnowledgeEntryAction = 'rejected' | 'corroborated' | 'updated_article' | 'created_article';

export interface KnowledgeEntry {
  articleId: string | null;
  sourceType: KnowledgeSourceType;
  deploymentId: string;
  // Scrubbed log excerpt; kept after the deployments row is pruned.
  rawSignal: string;
  action: KnowledgeEntryAction;
  librarianReasoning: string | null;
}

export interface KnowledgeRepository {
  // Active articles whose topic or framework tags overlap with tags, most
  // confident first.
  findActiveArticles(tags: string[], limit: number): Promise<KnowledgeArticle[]>;
  setConfidence(articleId: string, confidence: number): Promise<void>;
  updateBody(articleId: string, body: string): Promise<void>;
  create(article: NewKnowledgeArticle): Promise<KnowledgeArticle>;
  recordEntry(entry: KnowledgeEntry): Promise<void>;
}

interface ArticleRow {
  id: string;
  slug: string;
  title: string;
  body: string;
  topic_tags: string[] | null;
  framework_tags: string[] | null;
  confidence: number | null;
}

const ARTICLE_COLUMNS = 'id,slug,title,body,topic_tags,framework_tags,confidence';
// Tags are interpolated into a PostgREST filter; anything else is dropped.
const SAFE_TAG = /^[a-z0-9-]+$/;

export interface PostgrestKnowledgeRepositoryOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetch?: typeof fetch;
}

export class PostgrestKnowledgeRepository implements KnowledgeRepository {
  private readonly restUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: PostgrestKnowledgeRepositoryOptions) {
    this.restUrl = `${options.supabaseUrl.replace(/\/+$/, '')}/rest/v1`;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async findActiveArticles(tags: string[], limit: number): Promise<KnowledgeArticle[]> {
    const safeTags = tags.filter((tag) => SAFE_TAG.test(tag));
    if (safeTags.length === 0) return [];
    const tagList = safeTags.join(',');

    const params = new URLSearchParams({
      select: ARTICLE_COLUMNS,
      status: 'eq.active',
      or: `(topic_tags.ov.{${tagList}},framework_tags.ov.{${tagList}})`,
      order: 'confidence.desc',
      limit: String(limit),
    });
    const rows = await this.request<ArticleRow[]>('GET', `knowledge_articles?${params}`);
    return rows.map(toArticle);
  }

  async setConfidence(articleId: string, confidence: number): Promise<void> {
    await this.request('PATCH', `knowledge_articles?id=eq.${encodeURIComponent(articleId)}`, { body: { confidence } });
  }

  async updateBody(articleId: string, body: string): Promise<void> {
    await this.request('PATCH', `knowledge_articles?id=eq.${encodeURIComponent(articleId)}`, {
      body: { body, updated_at: new Date().toISOString() },
    });
  }

  async create(article: NewKnowledgeArticle): Promise<KnowledgeArticle> {
    const rows = await this.request<ArticleRow[]>('POST', `knowledge_articles?select=${ARTICLE_COLUMNS}`, {
      body: {
        slug: article.slug,
        title: article.title,
        body: article.body,
        topic_tags: article.topicTags,
        framework_tags: article.frameworkTags,
      },
      returnRows: true,
    });
    if (!rows[0]) throw new Error('knowledge_articles insert returned no row');
    return toArticle(rows[0]);
  }

  async recordEntry(entry: KnowledgeEntry): Promise<void> {
    await this.request('POST', 'knowledge_entries', {
      body: {
        article_id: entry.articleId,
        source_type: entry.sourceType,
        deployment_id: entry.deploymentId,
        raw_signal: entry.rawSignal,
        action: entry.action,
        librarian_reasoning: entry.librarianReasoning,
      },
    });
  }

  // Reads (GET) and writes with returnRows parse the JSON body; other writes
  // ask PostgREST for an empty response.
  private async request<T = unknown>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    { body, returnRows = false }: { body?: unknown; returnRows?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      apikey: this.options.serviceRoleKey,
      Authorization: `Bearer ${this.options.serviceRoleKey}`,
    };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers.Prefer = returnRows ? 'return=representation' : 'return=minimal';
    }

    const response = await this.fetchImpl(`${this.restUrl}/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`PostgREST ${method} ${path.split('?')[0]} failed: ${response.status} ${await response.text()}`);
    }
    if (method === 'GET' || returnRows) return (await response.json()) as T;
    await response.body?.cancel();
    return undefined as T;
  }
}

function toArticle(row: ArticleRow): KnowledgeArticle {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    body: row.body,
    topicTags: row.topic_tags ?? [],
    frameworkTags: row.framework_tags ?? [],
    confidence: row.confidence ?? 1,
  };
}
