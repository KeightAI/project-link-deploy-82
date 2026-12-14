import { config } from 'dotenv';

// Platform secrets, read once at startup and then deleted from process.env.
//
// The worker runs untrusted user code: `npm install` lifecycle scripts,
// `postinstall`, and the framework build that `sst deploy` spawns (e.g.
// `next build`). Every child process inherits process.env by default, so
// anything left there is readable by any repo we deploy: the platform AWS
// keys, the Supabase service-role key (full DB access across tenants), the
// LLM key. Deleting them here means no spawn, now or added later, can pass
// them on by accident. Code that needs a secret imports it from this module.
//
// This module must be imported before anything reads these variables.

config();

const SECRET_ENV_VARS = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_PROFILE',
  'SUPABASE_SERVICE_ROLE_KEY',
  'LLM_API_KEY',
  'ZAI_API_KEY',
  'LAMINAR_PROJECT_API_KEY',
  'GITHUB_TOKEN',
] as const;

const captured: Partial<Record<(typeof SECRET_ENV_VARS)[number], string>> = {};
for (const name of SECRET_ENV_VARS) {
  if (process.env[name]) captured[name] = process.env[name];
  delete process.env[name];
}

export const secrets = {
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  supabaseServiceRoleKey: captured.SUPABASE_SERVICE_ROLE_KEY ?? '',
  // The agent's LLM: any OpenAI-compatible API. Defaults to Z.ai; ZAI_API_KEY
  // is still accepted so existing Fly secrets keep working.
  llm: {
    apiKey: captured.LLM_API_KEY || captured.ZAI_API_KEY || '',
    baseUrl: process.env.LLM_BASE_URL || undefined,
    model: process.env.LLM_MODEL || undefined,
  },
  // Captured so it never reaches child processes; the Laminar telemetry
  // adapter that will use it is still a stub (agent/src/telemetry/laminar.ts).
  laminarProjectApiKey: captured.LAMINAR_PROJECT_API_KEY ?? '',
  // The platform IAM user. Once every deploy goes through a customer
  // connection, this user only needs sts:AssumeRole.
  platformAws: captured.AWS_ACCESS_KEY_ID && captured.AWS_SECRET_ACCESS_KEY
    ? {
        accessKeyId: captured.AWS_ACCESS_KEY_ID,
        secretAccessKey: captured.AWS_SECRET_ACCESS_KEY,
        sessionToken: captured.AWS_SESSION_TOKEN,
      }
    : null,
  // Region for STS calls and for platform-account deploys.
  platformAwsRegion: process.env.AWS_REGION || 'eu-central-1',
  // Temporary: while 'true', a deploy job with no aws_connection_id still
  // deploys into the platform's own AWS account, as before. Turn off once
  // users can connect their own accounts (see aws-connect-ui), then cut the
  // platform IAM user down to sts:AssumeRole.
  allowPlatformAccountDeploys: process.env.ALLOW_PLATFORM_ACCOUNT_DEPLOYS === 'true',
};
