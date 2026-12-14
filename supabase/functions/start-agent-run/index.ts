/// <reference lib="deno.ns" />
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.9';
import { requireAllowedUser } from '../_shared/allowlist.ts';

// Queues a chat generation for the worker and returns its id:
//
//   POST { conversationHistory, userMessage, selectedServices?, repo: { name, url, branch? }, repoAnalysis? }
//   → 200 { runId }
//
// The worker runs the agent (generate → check → self-correct, agent/) and
// writes progress and the result to the agent_runs row, which the client
// polls under RLS. The body is the agent's GenerationRequest; it is checked
// here because the worker passes it to the model as is.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const MAX_MESSAGE_CHARS = 10_000;
const MAX_HISTORY_MESSAGES = 100;
const MAX_HISTORY_CHARS = 100_000;
const MAX_ANALYSIS_CHARS = 50_000;
const UNIQUE_VIOLATION = '23505';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface GenerationRequest {
  conversationHistory: ChatMessage[];
  userMessage: string;
  selectedServices: string[];
  repo: { name: string; url: string; branch?: string };
  repoAnalysis: Record<string, unknown> | null;
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Returns the request, or the reason it is invalid.
function parseRequest(body: unknown): GenerationRequest | string {
  if (!isRecord(body)) return 'Request body must be a JSON object';

  const { userMessage, conversationHistory, selectedServices = [], repo, repoAnalysis = null } = body;

  if (!isString(userMessage) || !userMessage.trim()) return 'userMessage is required';
  if (userMessage.length > MAX_MESSAGE_CHARS) return `userMessage is longer than ${MAX_MESSAGE_CHARS} characters`;

  if (!Array.isArray(conversationHistory)) return 'conversationHistory must be an array';
  if (conversationHistory.length > MAX_HISTORY_MESSAGES) return `conversationHistory has more than ${MAX_HISTORY_MESSAGES} messages`;
  const history: ChatMessage[] = [];
  let historyChars = 0;
  for (const message of conversationHistory) {
    if (!isRecord(message) || !isString(message.content)) return 'conversationHistory entries need a string content';
    // System notes from the UI are dropped here, as the model never saw them.
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    historyChars += message.content.length;
    history.push({ role: message.role, content: message.content });
  }
  if (historyChars > MAX_HISTORY_CHARS) return `conversationHistory is longer than ${MAX_HISTORY_CHARS} characters`;

  if (!Array.isArray(selectedServices) || !selectedServices.every(isString)) return 'selectedServices must be an array of strings';

  if (!isRecord(repo) || !isString(repo.name) || !isString(repo.url)) return 'repo.name and repo.url are required';
  // Empty is allowed: the project has no clone URL, so the run skips validation.
  if (repo.url && !/^https?:\/\//.test(repo.url)) return 'repo.url must be an http(s) URL';
  if (repo.branch !== undefined && repo.branch !== null && !isString(repo.branch)) return 'repo.branch must be a string';

  if (repoAnalysis !== null && !isRecord(repoAnalysis)) return 'repoAnalysis must be an object';
  if (repoAnalysis && JSON.stringify(repoAnalysis).length > MAX_ANALYSIS_CHARS) return 'repoAnalysis is too large';

  return {
    conversationHistory: history,
    userMessage,
    selectedServices,
    repo: { name: repo.name, url: repo.url, ...(isString(repo.branch) && repo.branch ? { branch: repo.branch } : {}) },
    repoAnalysis,
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // Invite-only: signed-in user whose email is on public.allowed_emails.
  const gate = await requireAllowedUser(req, corsHeaders);
  if (!gate.ok) return gate.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Request body must be valid JSON' }, 400);
  }
  const request = parseRequest(body);
  if (typeof request === 'string') return json({ error: request }, 400);

  try {
    // Service role: users can read their runs but never create or edit them.
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { data, error } = await supabase
      .from('agent_runs')
      .insert({ user_id: gate.user.id, kind: 'generate', input: request })
      .select('id')
      .single();

    if (error?.code === UNIQUE_VIOLATION) {
      return json({ error: 'A generation is already running for your account. Wait for it to finish and try again.' }, 409);
    }
    if (error) throw error;

    return json({ runId: data.id });
  } catch (error) {
    console.error('Error in start-agent-run function:', error);
    return json({ error: 'Could not start the generation. Please try again.' }, 500);
  }
});
