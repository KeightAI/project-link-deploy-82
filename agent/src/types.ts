// Public contracts of the agent. Everything a caller (the worker, the evals
// runner) passes in or gets back is defined here, so the facade in index.ts
// is the only thing outside code needs to import.

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

// Signals from the analyze-repository edge function. Every field is optional:
// analysis is best-effort and older conversations may not have it at all.
export interface RepoAnalysis {
  framework?: string | null;
  buildTool?: string | null;
  buildCommand?: string | null;
  dependencies?: string[];
  awsSdkUsage?: string[];
  envVars?: string[];
  hasApiRoutes?: boolean;
  dbLibraries?: string[];
  externalServices?: string[];
  sourceFilesScanned?: number;
}

export interface RepoRef {
  name: string;
  url: string;
  branch?: string;
}

export interface GenerationRequest {
  // The chat so far, including the user message for this turn.
  conversationHistory: ChatMessage[];
  userMessage: string;
  selectedServices?: string[];
  repo: RepoRef;
  repoAnalysis?: RepoAnalysis | null;
}

export interface RequiredPackages {
  dependencies: string[];
  devDependencies: string[];
}

// One model answer, normalised. This is the shape the frontend renders.
export interface GeneratedInfrastructure {
  message: string;
  sstConfig: string;
  suggestedChanges: string;
  requiredPackages: RequiredPackages;
}

export type ValidationOutcome =
  | { status: 'passed' }
  | { status: 'failed'; error: string }
  // The validator could not give an answer (timeout, infrastructure error).
  // Validation fails open: the user still gets the config, marked unchecked.
  | { status: 'skipped'; reason: string };

// Which check produced an attempt's outcome. Static checks run first and
// are instant; the validator (tsc in a real workspace) only runs on configs
// that pass them.
export type CheckStage = 'parse' | 'static' | 'validator';

export interface GenerationAttempt {
  attempt: number;
  stage: CheckStage;
  outcome: ValidationOutcome;
  durationMs: number;
}

export interface GenerationRunResult extends GeneratedInfrastructure {
  validation: {
    status: ValidationOutcome['status'];
    attempts: number;
    lastError?: string;
  };
  attempts: GenerationAttempt[];
}

// Progress of a generation run, reported as it happens. Structured on
// purpose: the frontend decides how to word each step.
export type RunProgressEvent =
  | { type: 'generating'; attempt: number }
  | { type: 'checking'; attempt: number }
  // The validator is queued behind other heavy work (e.g. a deploy).
  | { type: 'waiting_for_capacity'; attempt: number }
  | { type: 'check_failed'; attempt: number; stage: CheckStage; error: string };

export type DeploymentOutcome = 'completed' | 'failed';

export interface DeploymentForAnalysis {
  id: string;
  jobType: string | null;
  // Config text that was deployed or validated, if known. Used for tags.
  configText: string | null;
  logs: string | null;
  outcome: DeploymentOutcome;
}

export interface Logger {
  info(message: string, ...details: unknown[]): void;
  warn(message: string, ...details: unknown[]): void;
  error(message: string, ...details: unknown[]): void;
}
