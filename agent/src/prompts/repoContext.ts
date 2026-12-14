import type { RepoAnalysis, RepoRef } from '../types';

const MAX_LISTED_DEPENDENCIES = 15;

// The REPOSITORY CONTEXT block of the system prompt. Moved verbatim from
// the generate-infrastructure edge function.
export function buildRepoContext(repo: RepoRef, analysis: RepoAnalysis | null | undefined): string {
  let context = `- Repository: ${repo.name} (${repo.url})`;
  if (!analysis) return context;

  if (analysis.framework) context += `\n- Framework: ${analysis.framework}`;
  if (analysis.buildTool) context += `\n- Build Tool: ${analysis.buildTool}`;
  if (analysis.buildCommand) context += `\n- Build Command: ${analysis.buildCommand}`;

  if (analysis.dependencies && analysis.dependencies.length > 0) {
    const top = analysis.dependencies.slice(0, MAX_LISTED_DEPENDENCIES);
    const more = analysis.dependencies.length - MAX_LISTED_DEPENDENCIES;
    context += `\n- package.json dependencies: ${top.join(', ')}${more > 0 ? ` (+${more} more)` : ''}`;
  }

  // Source file scan results — these are the most valuable signals
  if (analysis.awsSdkUsage && analysis.awsSdkUsage.length > 0) {
    context += `\n- AWS SDK imports found in source: ${analysis.awsSdkUsage.join(', ')}`;
    context += `\n  → MUST include corresponding sst.aws.* resources for these`;
  }

  if (analysis.envVars && analysis.envVars.length > 0) {
    context += `\n- Environment variables used in code: ${analysis.envVars.join(', ')}`;
    context += `\n  → Wire these into sst.aws.Nextjs environment: {} block`;
  }

  if (analysis.hasApiRoutes) {
    context += `\n- Has API routes: yes (server-side code detected — use sst.aws.Nextjs, not static)`;
  }

  if (analysis.dbLibraries && analysis.dbLibraries.length > 0) {
    context += `\n- Database libraries: ${analysis.dbLibraries.join(', ')}`;
    context += `\n  → Consider sst.aws.Postgres or sst.aws.Dynamo depending on library`;
  }

  if (analysis.externalServices && analysis.externalServices.length > 0) {
    context += `\n- External service libraries: ${analysis.externalServices.join(', ')}`;
    context += `\n  → Ensure their API keys are included in environment: {} and listed in requiredDependencies`;
  }

  if (analysis.sourceFilesScanned) {
    context += `\n- Source files scanned: ${analysis.sourceFilesScanned}`;
  }

  return context;
}
