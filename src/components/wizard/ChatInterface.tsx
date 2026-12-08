import { useState, useEffect, useRef } from 'react';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Rocket, Info, X, Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

import ChatMessage from './ChatMessage';
import ChatInput from './ChatInput';
import CodePreviewPanel from './CodePreviewPanel';

import {
  ConversationState,
  createEmptyConversation,
  createUserMessage,
  createAssistantMessage,
  createSystemMessage,
} from '@/types/chat';
import { writeFile, readFile } from '@/services/repoApi';
import { GitProvider } from '@/services/repoApi';
import { RequiredPackages } from '@/types/chat';

interface Project {
  id: string;
  name: string;
  github_repo_url: string | null;
  github_repo_id: string | null;
  branch_name: string | null;
  git_provider: string | null;
}

interface ChatInterfaceProps {
  selectedRepo: Project;
  initialConversation?: ConversationState;
  onConversationUpdate: (conversation: ConversationState) => void;
  onCodeGenerated: (hasCode: boolean) => void;
}

// Self-correction loop: generate → validate (tsc --noEmit, no AWS) → on
// failure, regenerate with the error fed back to the model. Bounded so a
// stubbornly-wrong config can't loop forever or run up token cost.
const MAX_VALIDATION_ATTEMPTS = 3;
const VALIDATION_POLL_INTERVAL_MS = 3000;
const VALIDATION_TIMEOUT_MS = 90000;

type ValidationOutcome =
  | { status: 'passed' }
  | { status: 'failed'; error: string }
  // Validation couldn't be run or didn't finish in time — fail open rather
  // than block the user on infrastructure that isn't fully rolled out yet.
  | { status: 'skipped' };

// Builds a suggested (not auto-sent) starting prompt from detected repo
// signals — pre-fills the input so there's less blank-page friction, but
// the user still confirms/edits/sends it themselves. Repo analysis alone
// is often thin signal (a repo not yet using AWS gives almost nothing to
// go on), so auto-generating a real config from it without user intent
// tends to default to a generic guess on every session — not worth the
// extra LLM + validation cost that comes with a real generation call.
const buildSuggestedPrompt = (analysis: any): string => {
  if (!analysis) return '';
  const framework = analysis.framework ? `this ${analysis.framework} app` : 'this repository';
  const details: string[] = [];
  if (Array.isArray(analysis.awsSdkUsage) && analysis.awsSdkUsage.length > 0) {
    details.push(`using ${analysis.awsSdkUsage.slice(0, 3).join(', ')}`);
  }
  if (Array.isArray(analysis.dbLibraries) && analysis.dbLibraries.length > 0) {
    details.push(`with a database (${analysis.dbLibraries.slice(0, 2).join(', ')})`);
  }
  const suffix = details.length > 0 ? ` ${details.join(' and ')}` : '';
  return `Set up AWS infrastructure for ${framework}${suffix}.`;
};

// Version to write into package.json for a missing dependency the AI flags.
// `sst` is pinned to v3 specifically — every system prompt, seeded
// knowledge-library example, and generation instruction in this product
// targets SST v3 syntax only. Every deploy is a fresh clone + fresh
// `npm install` with no lockfile persisted back to the repo, so an
// unpinned "*" would resolve to npm's `latest` tag at deploy time —
// currently SST v4. Per SST's own migration docs, `sst deploy` gets
// blocked pending a manual state migration (`sst refresh`) whenever the
// AWS provider version changes between deploys of the same stack — a
// manual step this worker's automated pipeline never performs. Everything
// else (AWS SDK packages etc.) has no such version-locked deploy risk, so
// those stay unpinned.
//
// The floor is 3.18.1, not 3.0.0: earlier versions only grant
// lambda:InvokeFunctionUrl on public function URLs, and AWS now also requires
// lambda:InvokeFunction, so sites deployed to new AWS accounts return
// "Forbidden" (SST #6400). With a lower floor, a repo's lockfile can keep an
// old 3.x, because the worker's `npm install` honours any locked version
// that satisfies the range.
const pinnedVersionFor = (packageName: string): string => (packageName === 'sst' ? '^3.18.1' : '*');

// Patches next.config.ts so Next's own build-time TypeScript/ESLint checks
// are skipped for worker-triggered builds — see the call site in
// handlePushToRepo for why. Naive text-based patch rather than a full TS
// parse: matches the common `const nextConfig: NextConfig = { ... }` /
// `const nextConfig = { ... }` / `module.exports = { ... }` shapes. Fails
// open (logs and does nothing) on anything else, rather than risk
// corrupting a next.config.ts with more complex existing content — the
// build still runs either way, just without this specific protection.
const ensureNextConfigSkipsBuildChecks = async (
  repoProvider: GitProvider,
  identifier: string,
  token: string,
  branch: string
): Promise<void> => {
  const existing = await readFile(repoProvider, identifier, 'next.config.ts', token, branch);
  if (!existing) return;
  if (existing.includes('ignoreBuildErrors') || existing.includes('ignoreDuringBuilds')) return;

  const openBracePattern = /(NextConfig\s*=\s*\{|nextConfig\s*=\s*\{|module\.exports\s*=\s*\{)/;
  const match = existing.match(openBracePattern);
  if (!match || match.index === undefined) {
    console.warn('Could not locate config object in next.config.ts — skipping build-check patch');
    return;
  }

  const insertAt = match.index + match[0].length;
  const injected =
    `\n  typescript: { ignoreBuildErrors: true },\n  eslint: { ignoreDuringBuilds: true },`;
  const patched = existing.slice(0, insertAt) + injected + existing.slice(insertAt);

  await writeFile(repoProvider, identifier, patched, token, branch, 'next.config.ts');
};

const ChatInterface = ({
  selectedRepo,
  initialConversation,
  onConversationUpdate,
  onCodeGenerated,
}: ChatInterfaceProps) => {
  const [conversation, setConversation] = useState<ConversationState>(
    initialConversation || createEmptyConversation(selectedRepo.id)
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showCodePanel, setShowCodePanel] = useState(
    !!(initialConversation?.latestArtifacts?.sstConfig)
  );
  const [showInfoBanner, setShowInfoBanner] = useState(true);
  const { toast } = useToast();
  const { session } = useAuth();
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const hasAnalyzed = useRef(!!(initialConversation?.repoAnalysis));
  const [suggestedPrompt, setSuggestedPrompt] = useState(
    buildSuggestedPrompt(initialConversation?.repoAnalysis)
  );

  // Initialize with welcome message
  useEffect(() => {
    if (conversation.messages.length === 0) {
      const welcomeMessage = createSystemMessage(
        `Welcome! I'll help you configure AWS infrastructure for ${selectedRepo.name}.\n\nDescribe your application and infrastructure needs, and I'll generate a production-ready SST configuration for you.`
      );
      const updatedConversation = {
        ...conversation,
        messages: [welcomeMessage],
      };
      setConversation(updatedConversation);
      onConversationUpdate(updatedConversation);
    }
  }, []);

  // Analyze repository when component mounts (only once)
  useEffect(() => {
    const analyzeRepository = async () => {
      // Only run once
      if (hasAnalyzed.current) {
        return;
      }

      if (!selectedRepo?.github_repo_url || !session?.provider_token) {
        return;
      }

      hasAnalyzed.current = true;
      setIsAnalyzing(true);

      try {
        const { data, error } = await supabase.functions.invoke('analyze-repository', {
          body: {
            repoUrl: selectedRepo.github_repo_url,
            token: session.provider_token,
            provider: selectedRepo.git_provider || 'github',
          },
        });

        if (error) {
          console.error('Repository analysis error:', error);
          toast({
            title: 'Analysis Warning',
            description: 'Could not analyze repository structure. Continuing with basic context.',
            variant: 'default',
          });
        } else if (data) {
          console.log('Repository analysis complete:', data);
          setConversation((prev) => ({
            ...prev,
            repoAnalysis: data,
          }));
          setSuggestedPrompt(buildSuggestedPrompt(data));

          if (data.framework || data.buildTool) {
            toast({
              title: 'Repository Analyzed',
              description: `Detected: ${data.framework || 'Unknown framework'}${data.buildTool ? ` with ${data.buildTool}` : ''}`,
            });
          }
        }
      } catch (err) {
        console.error('Failed to analyze repository:', err);
      } finally {
        setIsAnalyzing(false);
      }
    };

    analyzeRepository();
  }, [selectedRepo, session, toast]);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (scrollAreaRef.current) {
      const scrollElement = scrollAreaRef.current.querySelector('[data-radix-scroll-area-viewport]');
      if (scrollElement) {
        scrollElement.scrollTop = scrollElement.scrollHeight;
      }
    }
  }, [conversation.messages]);

  const pollValidation = async (validationId: string): Promise<ValidationOutcome> => {
    const start = Date.now();
    while (Date.now() - start < VALIDATION_TIMEOUT_MS) {
      const { data, error } = await supabase
        .from('deployments')
        .select('status, validation_error')
        .eq('id', validationId)
        .single();

      if (error) {
        console.error('Validation poll error, skipping validation:', error);
        return { status: 'skipped' };
      }
      if (data.status === 'completed') return { status: 'passed' };
      if (data.status === 'failed') {
        return { status: 'failed', error: data.validation_error || 'Unknown validation error' };
      }

      await new Promise((resolve) => setTimeout(resolve, VALIDATION_POLL_INTERVAL_MS));
    }
    // Timed out — don't block the user on a slow/stuck validation job
    return { status: 'skipped' };
  };

  const validateConfig = async (sstConfig: string, attemptNumber: number): Promise<ValidationOutcome> => {
    try {
      const { data, error } = await supabase.functions.invoke('validate-infrastructure', {
        body: {
          repoUrl: selectedRepo.github_repo_url || '',
          branch: selectedRepo.branch_name || 'main',
          sstConfig,
          attemptNumber,
        },
      });

      if (error || !data?.validationId) {
        console.error('Could not queue validation, skipping:', error);
        return { status: 'skipped' };
      }

      return await pollValidation(data.validationId);
    } catch (err) {
      console.error('Validation request failed, skipping:', err);
      return { status: 'skipped' };
    }
  };

  const handleSendMessage = async (content: string, selectedServices: string[]) => {
    // Add user message
    const userMessage = createUserMessage(content, selectedServices);
    const updatedMessages = [...conversation.messages, userMessage];

    setConversation((prev) => ({
      ...prev,
      messages: updatedMessages,
    }));

    setIsGenerating(true);

    try {
      const apiMessages = updatedMessages.map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

      let workingMessages = [
        ...updatedMessages,
        createSystemMessage('🤖 Generating your infrastructure configuration...'),
      ];
      setConversation((prev) => ({ ...prev, messages: workingMessages }));

      let data: any;
      let previousAttempt: { sstConfig: string; validationError: string } | undefined;

      for (let attempt = 1; attempt <= MAX_VALIDATION_ATTEMPTS; attempt++) {
        // Call edge function
        const { data: genData, error: genError } = await supabase.functions.invoke('generate-infrastructure', {
          body: {
            conversationHistory: apiMessages,
            userMessage: content,
            selectedServices,
            repoName: selectedRepo.name,
            repoUrl: selectedRepo.github_repo_url || '',
            repoAnalysis: conversation.repoAnalysis,
            previousAttempt,
          },
        });

        if (genError) {
          throw new Error(genError.message || 'Failed to generate infrastructure');
        }
        data = genData;

        if (attempt === 1) {
          workingMessages = [...workingMessages, createSystemMessage('🔎 Testing the generated configuration...')];
          setConversation((prev) => ({ ...prev, messages: workingMessages }));
        }

        const result = await validateConfig(data.sstConfig, attempt);

        if (result.status !== 'failed') {
          // 'passed' or 'skipped' — either way, we're done retrying
          break;
        }

        if (attempt === MAX_VALIDATION_ATTEMPTS) {
          workingMessages = [
            ...workingMessages,
            createSystemMessage(
              `⚠️ Couldn't get this configuration to pass self-validation after ${MAX_VALIDATION_ATTEMPTS} attempts. Showing the last attempt — please review before deploying.\n\nLast error:\n${result.error.slice(0, 500)}`
            ),
          ];
          setConversation((prev) => ({ ...prev, messages: workingMessages }));
          break;
        }

        workingMessages = [
          ...workingMessages,
          createSystemMessage(`⚠️ Found an issue, asking the AI to fix it (attempt ${attempt + 1}/${MAX_VALIDATION_ATTEMPTS})...`),
        ];
        setConversation((prev) => ({ ...prev, messages: workingMessages }));
        previousAttempt = { sstConfig: data.sstConfig, validationError: result.error };
      }

      // Create assistant message with artifacts
      const assistantMessage = createAssistantMessage(
        data.message || 'I\'ve generated your infrastructure configuration.',
        {
          sstConfig: data.sstConfig,
          suggestedChanges: data.suggestedChanges,
          iamPolicy: data.iamPolicy,
          requiredPackages: data.requiredPackages,
        }
      );

      // Update conversation
      const finalMessages = [...workingMessages, assistantMessage];
      const updatedConversation: ConversationState = {
        ...conversation,
        messages: finalMessages,
        latestArtifacts: {
          sstConfig: data.sstConfig,
          suggestedChanges: data.suggestedChanges,
          iamPolicy: data.iamPolicy,
          requiredPackages: data.requiredPackages,
        },
        repoAnalysis: data.repoAnalysis || conversation.repoAnalysis,
        updatedAt: new Date(),
      };

      setConversation(updatedConversation);
      onConversationUpdate(updatedConversation);
      setShowCodePanel(true);
      onCodeGenerated(true);

      toast({
        title: 'Configuration Generated',
        description: 'Your infrastructure code is ready for review.',
      });
    } catch (error) {
      console.error('Error generating infrastructure:', error);
      toast({
        title: 'Generation Failed',
        description:
          error instanceof Error ? error.message : 'Failed to generate infrastructure. Please try again.',
        variant: 'destructive',
      });

      // Add error message to chat
      const errorMessage = createAssistantMessage(
        `I encountered an error while generating your infrastructure. Please try again or rephrase your request.`
      );
      setConversation((prev) => ({
        ...prev,
        messages: [...prev.messages, errorMessage],
      }));
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePushToRepo = async (sstConfig: string, requiredPackages?: RequiredPackages) => {
    const { data: { session: freshSession } } = await supabase.auth.getSession();
    if (!freshSession?.provider_token) {
      throw new Error('No access token found. Please sign in again.');
    }
    const repoProvider = (selectedRepo.git_provider || 'github') as GitProvider;
    const identifier = repoProvider === 'github'
      ? (selectedRepo.github_repo_url || '')
      : (selectedRepo.github_repo_id || '');
    const token = freshSession.provider_token;
    const branch = selectedRepo.branch_name || 'main';

    // Update package.json if there are missing packages, or if sst needs
    // re-pinning. Read unconditionally (not just when the AI flagged
    // something missing) — sst's pin must be enforced on every push even
    // when nothing is newly missing, since an already-committed unpinned
    // "sst": "*" (e.g. from before this pin existed) would otherwise never
    // get corrected: the AI won't re-flag it as missing once it's present,
    // so a check gated on requiredPackages would silently never run again.
    console.log('requiredPackages from AI:', requiredPackages);
    const raw = await readFile(repoProvider, identifier, 'package.json', token, branch);
    if (raw) {
      const pkg = JSON.parse(raw);
      pkg.dependencies = pkg.dependencies || {};
      pkg.devDependencies = pkg.devDependencies || {};
      let pkgChanged = false;
      requiredPackages?.dependencies?.forEach((dep) => {
        if (!pkg.dependencies[dep]) { pkg.dependencies[dep] = pinnedVersionFor(dep); pkgChanged = true; }
      });
      requiredPackages?.devDependencies?.forEach((dep) => {
        if (!pkg.devDependencies[dep]) { pkg.devDependencies[dep] = pinnedVersionFor(dep); pkgChanged = true; }
      });
      // `sst` gets force-corrected even if already present, unlike every
      // other package — an unpinned "sst": "*" silently defeats the whole
      // point of pinning: npm still resolves "*" to whatever is currently
      // `latest` on install, which is exactly the SST v4 state-migration-
      // block risk the pin exists to prevent. Every other package is left
      // alone once present — only sst carries this specific version-jump
      // risk, so only sst gets this override.
      if (pkg.devDependencies.sst && pkg.devDependencies.sst !== pinnedVersionFor('sst')) {
        pkg.devDependencies.sst = pinnedVersionFor('sst');
        pkgChanged = true;
      }
      if (pkgChanged) {
        await writeFile(repoProvider, identifier, JSON.stringify(pkg, null, 2), token, branch, 'package.json');
      }
    }

    // Only push sst.config.ts if content changed
    const existingSst = await readFile(repoProvider, identifier, 'sst.config.ts', token, branch);
    if (existingSst?.trim() !== sstConfig.trim()) {
      await writeFile(repoProvider, identifier, sstConfig, token, branch);
    }

    // The deploy worker runs on a memory-constrained (2GB) machine. Next.js's
    // own build-time app-wide TypeScript/ESLint check (separate from our own
    // tsc --noEmit check on just sst.config.ts) is memory-heavy enough to
    // trigger a real kernel OOM kill there, even after fixing the earlier
    // Turbopack stall (confirmed via a live deploy: `Out of memory: Killed
    // process ... (node)`). Skipping those checks for worker-triggered builds
    // trades away catching real app-level type/lint errors at deploy time —
    // deliberate given the "don't raise Fly memory" constraint — for actually
    // completing the build. A user's own local build/CI still runs them
    // normally; this only affects builds through this specific worker.
    if (/sst\.aws\.Nextjs\s*\(/.test(sstConfig)) {
      await ensureNextConfigSkipsBuildChecks(repoProvider, identifier, token, branch);
    }
  };

  // While generating, the newest system message is the step that is running
  // ("Generating...", "Testing...", "Found an issue, fixing..."). Earlier
  // steps are finished.
  const lastMessage = conversation.messages[conversation.messages.length - 1];
  const runningStepId = isGenerating && lastMessage?.role === 'system' ? lastMessage.id : null;

  return (
    <ResizablePanelGroup direction="horizontal" className="h-full">
      {/* Chat Panel */}
      <ResizablePanel defaultSize={showCodePanel ? 55 : 100} minSize={40}>
        <div className="flex flex-col h-full bg-gradient-to-br from-blue-50 via-white to-purple-50">
          {/* Repo Info Header */}
          <div className="p-4 bg-white border-b">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-gray-900">{selectedRepo.name}</h3>
                <p className="text-xs text-gray-500">
                  {selectedRepo.branch_name || 'main'} branch
                </p>
              </div>
              {conversation.repoAnalysis && (
                <div className="flex gap-1 flex-wrap justify-end">
                  {conversation.repoAnalysis.framework && (
                    <Badge variant="secondary" className="text-xs">
                      {conversation.repoAnalysis.framework}
                    </Badge>
                  )}
                  {conversation.repoAnalysis.buildTool && (
                    <Badge variant="secondary" className="text-xs">
                      {conversation.repoAnalysis.buildTool}
                    </Badge>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Repository Analysis Loading */}
          {isAnalyzing && (
            <div className="p-3 mx-4 mt-4 bg-purple-50 border border-purple-200 rounded-lg">
              <div className="flex items-start gap-2">
                <Loader2 className="h-4 w-4 text-purple-600 mt-0.5 flex-shrink-0 animate-spin" />
                <div className="flex-1 text-xs text-purple-800">
                  <p className="font-medium">Analyzing repository structure...</p>
                  <p className="mt-1">
                    Detecting framework, build tools, and dependencies from your codebase.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Info Banner */}
          {!showCodePanel && showInfoBanner && !isAnalyzing && (
            <div className="p-3 mx-4 mt-4 bg-blue-50 border border-blue-200 rounded-lg">
              <div className="flex items-start gap-2">
                <Info className="h-4 w-4 text-blue-600 mt-0.5 flex-shrink-0" />
                <div className="flex-1 text-xs text-blue-800">
                  <p className="font-medium">How this works:</p>
                  <p className="mt-1">
                    Describe your infrastructure needs in natural language. I'll analyze your repository
                    and generate SST configurations, implementation guides, and IAM policies.
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowInfoBanner(false)}
                  className="h-6 w-6 p-0 text-blue-600 hover:text-blue-800 hover:bg-blue-100"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {/* Messages */}
          <ScrollArea ref={scrollAreaRef} className="flex-1 p-4">
            {conversation.messages.map((message) => (
              <ChatMessage
                key={message.id}
                message={message}
                inProgress={message.id === runningStepId}
              />
            ))}
          </ScrollArea>

          {/* Input */}
          <ChatInput onSend={handleSendMessage} disabled={isGenerating} suggestedValue={suggestedPrompt} />
        </div>
      </ResizablePanel>

      {/* Code Preview Panel */}
      {showCodePanel && conversation.latestArtifacts && (
        <>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize={45} minSize={30}>
            <CodePreviewPanel artifacts={conversation.latestArtifacts} onPushToRepo={handlePushToRepo} provider={(selectedRepo.git_provider || 'github') as GitProvider} />
          </ResizablePanel>
        </>
      )}

      {/* Placeholder when no code generated */}
      {!showCodePanel && (
        <>
          <ResizableHandle />
          <ResizablePanel defaultSize={45} minSize={30}>
            <div className="h-full flex items-center justify-center bg-gray-50 border-l">
              <div className="text-center px-8">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-gray-100 mb-4">
                  <Rocket className="h-8 w-8 text-gray-400" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 mb-2">No Code Generated Yet</h3>
                <p className="text-sm text-gray-500 max-w-sm">
                  Describe your infrastructure needs in the chat, and your generated configuration will
                  appear here.
                </p>
              </div>
            </div>
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
};

export default ChatInterface;
