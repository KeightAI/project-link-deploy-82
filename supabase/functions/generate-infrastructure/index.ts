import "https://deno.land/x/xhr@0.1.0/mod.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { getSystemPrompt } from './prompts.ts';
import { buildKnowledgeContext, deriveTagsFromRepoAnalysis, deriveTagsFromUserMessage } from './knowledge.ts';
import { requireAllowedUser } from '../_shared/allowlist.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Invite-only: signed-in user whose email is on public.allowed_emails.
  const gate = await requireAllowedUser(req, corsHeaders);
  if (!gate.ok) return gate.response;

  try {
    console.log('Function invoked, parsing request body...');
    const requestBody = await req.json();
    console.log('Request body received:', JSON.stringify(requestBody, null, 2));

    const {
      conversationHistory,
      userMessage,
      selectedServices,
      repoName,
      repoUrl,
      repoAnalysis,
      // Set when this call is a retry after a failed self-check (see
      // validate-infrastructure / the worker's 'validate' job type) — lets
      // the model see its own mistake and fix it instead of starting over.
      previousAttempt,
      // Backward compatibility
      prompt
    } = requestBody;

    // Use new format or fall back to old format
    const currentMessage = userMessage || prompt;

    console.log('Checking for Z.ai API key...');
    const ZAI_API_KEY = Deno.env.get('ZAI_API_KEY');
    if (!ZAI_API_KEY) {
      console.error('Z.ai API key not found in environment');
      throw new Error('Z.ai API key not found');
    }
    console.log('Z.ai API key found');

    // Build repo context with detailed analysis
    let repoContext = `- Repository: ${repoName} (${repoUrl})`;
    if (repoAnalysis) {
      if (repoAnalysis.framework) repoContext += `\n- Framework: ${repoAnalysis.framework}`;
      if (repoAnalysis.buildTool) repoContext += `\n- Build Tool: ${repoAnalysis.buildTool}`;
      if (repoAnalysis.buildCommand) repoContext += `\n- Build Command: ${repoAnalysis.buildCommand}`;

      if (repoAnalysis.dependencies && repoAnalysis.dependencies.length > 0) {
        const topDeps = repoAnalysis.dependencies.slice(0, 15);
        repoContext += `\n- package.json dependencies: ${topDeps.join(', ')}${repoAnalysis.dependencies.length > 15 ? ` (+${repoAnalysis.dependencies.length - 15} more)` : ''}`;
      }

      // Source file scan results — these are the most valuable signals
      if (repoAnalysis.awsSdkUsage && repoAnalysis.awsSdkUsage.length > 0) {
        repoContext += `\n- AWS SDK imports found in source: ${repoAnalysis.awsSdkUsage.join(', ')}`;
        repoContext += `\n  → MUST include corresponding sst.aws.* resources for these`;
      }

      if (repoAnalysis.envVars && repoAnalysis.envVars.length > 0) {
        repoContext += `\n- Environment variables used in code: ${repoAnalysis.envVars.join(', ')}`;
        repoContext += `\n  → Wire these into sst.aws.Nextjs environment: {} block`;
      }

      if (repoAnalysis.hasApiRoutes) {
        repoContext += `\n- Has API routes: yes (server-side code detected — use sst.aws.Nextjs, not static)`;
      }

      if (repoAnalysis.dbLibraries && repoAnalysis.dbLibraries.length > 0) {
        repoContext += `\n- Database libraries: ${repoAnalysis.dbLibraries.join(', ')}`;
        repoContext += `\n  → Consider sst.aws.Postgres or sst.aws.Dynamo depending on library`;
      }

      if (repoAnalysis.externalServices && repoAnalysis.externalServices.length > 0) {
        repoContext += `\n- External service libraries: ${repoAnalysis.externalServices.join(', ')}`;
        repoContext += `\n  → Ensure their API keys are included in environment: {} and listed in requiredDependencies`;
      }

      if (repoAnalysis.sourceFilesScanned) {
        repoContext += `\n- Source files scanned: ${repoAnalysis.sourceFilesScanned}`;
      }
    }

    // Filter out system messages — only send user/assistant turns to OpenAI
    const apiMessages = conversationHistory
      ? conversationHistory.filter((msg: any) => msg.role === 'user' || msg.role === 'assistant')
      : [];

    // Determine if this is first message or a follow-up
    const isFirstMessage = apiMessages.length <= 1;

    // Best-effort: pull relevant lessons from the shared knowledge library.
    // Never blocks or breaks generation — buildKnowledgeContext fails open
    // and returns '' on any error (missing table, RLS issue, DB hiccup).
    // Repo-analysis tags alone are blind to what's being asked *this turn*
    // — a repo with no AWS usage yet always derives the same thin tag set,
    // so a request like "add a database instead" would never surface
    // DB-tagged articles without also reading the live message.
    const knowledgeTags = Array.from(new Set([
      ...deriveTagsFromRepoAnalysis(repoAnalysis),
      ...deriveTagsFromUserMessage(currentMessage),
    ]));
    const knowledgeContext = await buildKnowledgeContext(knowledgeTags);

    // Get the system prompt from the prompts module
    const systemPrompt = getSystemPrompt({
      repoContext,
      knowledgeContext,
      isFirstMessage
    });

    console.log('Generating infrastructure...');

    // Build messages for the AI API
    const messages: any[] = [];

    if (apiMessages.length > 0) {
      apiMessages.forEach((msg: any) => {
        messages.push({
          role: msg.role,
          content: msg.content,
        });
      });
    } else {
      // Single user message (no history)
      const userText = selectedServices && selectedServices.length > 0
        ? `Selected AWS Services: ${selectedServices.join(', ')}\n\n${currentMessage}`
        : currentMessage;
      messages.push({ role: 'user', content: userText });
    }

    // Self-correction turn: show the model its own failed config and the
    // exact validation error, and ask it to fix it rather than regenerate
    // from scratch.
    if (previousAttempt?.sstConfig && previousAttempt?.validationError) {
      messages.push({
        role: 'assistant',
        content: JSON.stringify({ sstConfig: previousAttempt.sstConfig }),
      });
      messages.push({
        role: 'user',
        content: `That configuration failed type-checking with the following error. Fix the mistake and return the corrected JSON response in the same required format — do not change anything unrelated to the error.\n\nERROR:\n${previousAttempt.validationError.slice(0, 4000)}`,
      });
    }

    const response = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ZAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'glm-5.1',
        // Was 4096 — too tight for a JSON response containing a full
        // sst.config.ts, a markdown implementation guide, and dependency
        // lists together; a more complex app's config could truncate,
        // returning finish_reason: "length" with empty content (observed
        // directly: "Error: No content in AI response. finish_reason:
        // length" on a real generation request).
        max_tokens: 8192,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages,
        ],
      }),
    });

    if (!response.ok) {
      const errorData = await response.text();
      console.error('AI engine error:', errorData);
      throw new Error(`AI engine error: ${response.status}`);
    }

    const data = await response.json();
    const generatedContent = data.choices[0].message.content;

    if (!generatedContent) {
      throw new Error(`No content in AI response. finish_reason: ${data.choices[0].finish_reason}`);
    }

    // Parse the JSON response
    let parsedContent;
    try {
      parsedContent = JSON.parse(generatedContent);

      // Normalise alternate key names the model sometimes uses
      if (!parsedContent.sstConfig) {
        parsedContent.sstConfig =
          parsedContent.sst_config ||
          parsedContent.config ||
          parsedContent.infrastructure ||
          parsedContent.sst ||
          parsedContent.sstconfig;
      }
      if (!parsedContent.suggestedChanges) {
        parsedContent.suggestedChanges =
          parsedContent.suggested_changes ||
          parsedContent.implementationGuide ||
          parsedContent.implementation_guide ||
          parsedContent.guide || '';
      }

      console.log('Parsed keys:', Object.keys(parsedContent));

      if (!parsedContent.sstConfig) {
        console.error('Missing sstConfig after normalisation. Got keys:', Object.keys(parsedContent));
        console.error('Raw content:', generatedContent.slice(0, 1000));
        throw new Error('Missing sstConfig in response');
      }
      if (!parsedContent.message) parsedContent.message = 'Infrastructure configuration generated.';
      if (!parsedContent.suggestedChanges) parsedContent.suggestedChanges = '';
      // Normalise flat fields into requiredPackages shape for the client
      parsedContent.requiredPackages = {
        dependencies: parsedContent.requiredDependencies || [],
        devDependencies: parsedContent.requiredDevDependencies || [],
      };
    } catch (parseError: any) {
      console.error('Failed to parse AI engine response:', parseError);
      console.error('Raw content was:', generatedContent);

      parsedContent = {
        message: "I encountered an error generating your infrastructure. Please try again.",
        sstConfig: "// Error generating configuration",
        suggestedChanges: `# Error\n\nFailed to parse response. Please try again.\n\nError: ${parseError.message || 'Unknown error'}`,
        requiredPackages: { dependencies: [], devDependencies: [] },
      };
    }

    return new Response(JSON.stringify(parsedContent), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error: unknown) {
    console.error('Error in generate-infrastructure function:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    return new Response(JSON.stringify({
      error: errorMessage,
      message: "I encountered an error while generating your infrastructure. Please try again.",
      sstConfig: "// Error generating configuration",
      suggestedChanges: "# Error\n\nFailed to generate suggested changes.",
      iamPolicy: "# Error generating IAM policy"
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});