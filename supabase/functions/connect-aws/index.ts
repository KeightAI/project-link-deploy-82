/// <reference lib="deno.ns" />
/// <reference lib="deno.unstable" />
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.9';
import { requireAllowedUser } from '../_shared/allowlist.ts';

// Connects a user's AWS account in two calls:
//
//   { action: 'start', region? }
//     Creates an aws_connections row with a fresh, server-generated
//     ExternalId and returns it, plus a CloudFormation quick-create link for
//     the deploy role when AWS_ROLE_TEMPLATE_URL is configured.
//
//   { action: 'link', connectionId }
//     Returns the same setup details again, to resume an unfinished setup.
//
//   { action: 'verify', connectionId, roleArn }
//     Saves the role ARN from the created stack, resets the connection to
//     'pending' and queues a 'verify_aws' job. The worker assumes the role
//     with the ExternalId and sets status 'verified' or 'failed' (with a
//     readable error). The client polls aws_connections for the result.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400'
};

const REGION_PATTERN = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const ROLE_ARN_PATTERN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@\/-]{1,512}$/;
const DEFAULT_REGION = 'eu-central-1';
const STACK_NAME = 'keight-ai-connect';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });

function quickCreateUrl(region: string, externalId: string): string | null {
  // The template has to be hosted on S3 for CloudFormation quick-create.
  const templateUrl = Deno.env.get('AWS_ROLE_TEMPLATE_URL');
  if (!templateUrl) return null;
  const params = new URLSearchParams({
    templateURL: templateUrl,
    stackName: STACK_NAME,
    param_ExternalId: externalId,
  });
  return `https://console.aws.amazon.com/cloudformation/home?region=${region}#/stacks/quickcreate?${params.toString()}`;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // Invite-only: signed-in user whose email is on public.allowed_emails.
  const gate = await requireAllowedUser(req, corsHeaders);
  if (!gate.ok) return gate.response;

  try {
    const authorization = req.headers.get('Authorization');
    if (!authorization) {
      return json({ error: 'Authentication error: Missing authorization header.' }, 401);
    }

    const userSupabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authorization } } }
    );
    const { data: { user }, error: userError } = await userSupabaseClient.auth.getUser();
    if (userError || !user) {
      return json({ error: 'Authentication error: Could not get user.' }, 401);
    }

    // Service role: users have no INSERT/UPDATE rights on aws_connections, so
    // they can never pick their own ExternalId or mark a connection verified.
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const body = await req.json();

    if (body.action === 'start') {
      const region = body.region ?? DEFAULT_REGION;
      if (typeof region !== 'string' || !REGION_PATTERN.test(region)) {
        return json({ error: `Invalid AWS region: ${region}` }, 400);
      }

      const externalId = crypto.randomUUID();
      const { data, error } = await supabase
        .from('aws_connections')
        .insert({ user_id: user.id, external_id: externalId, region, status: 'pending' })
        .select('id, external_id, region, status')
        .single();
      if (error) throw error;

      return json({
        connectionId: data.id,
        externalId: data.external_id,
        region: data.region,
        status: data.status,
        quickCreateUrl: quickCreateUrl(data.region, data.external_id),
      });
    }

    if (body.action === 'link') {
      // Setup link for an existing connection, so an unfinished setup can be
      // resumed later with the same ExternalId.
      const { connectionId } = body;
      if (typeof connectionId !== 'string' || !connectionId) {
        return json({ error: 'connectionId is required.' }, 400);
      }
      const { data, error } = await supabase
        .from('aws_connections')
        .select('id, external_id, region')
        .eq('id', connectionId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (error || !data) {
        return json({ error: 'AWS connection not found.' }, 404);
      }
      return json({
        connectionId: data.id,
        externalId: data.external_id,
        region: data.region,
        quickCreateUrl: quickCreateUrl(data.region, data.external_id),
      });
    }

    if (body.action === 'verify') {
      const { connectionId, roleArn } = body;
      if (typeof connectionId !== 'string' || !connectionId) {
        return json({ error: 'connectionId is required.' }, 400);
      }
      if (typeof roleArn !== 'string' || !ROLE_ARN_PATTERN.test(roleArn.trim())) {
        return json({ error: 'roleArn must be an IAM role ARN, e.g. arn:aws:iam::123456789012:role/KeightAIDeployRole.' }, 400);
      }

      const { data: connection, error: lookupError } = await supabase
        .from('aws_connections')
        .select('id')
        .eq('id', connectionId)
        .eq('user_id', user.id)
        .maybeSingle();
      if (lookupError || !connection) {
        return json({ error: 'AWS connection not found.' }, 404);
      }

      // Back to 'pending' until the worker has checked the (possibly new) role.
      const { error: updateError } = await supabase
        .from('aws_connections')
        .update({ role_arn: roleArn.trim(), status: 'pending', error: null, updated_at: new Date().toISOString() })
        .eq('id', connection.id);
      if (updateError) throw updateError;

      const { data: job, error: jobError } = await supabase
        .from('deployments')
        .insert({
          job_type: 'verify_aws',
          aws_connection_id: connection.id,
          user_id: user.id,
          repo_url: null,
          status: 'pending',
          created_at: new Date().toISOString(),
        })
        .select('id')
        .single();
      if (jobError) throw jobError;

      return json({ connectionId: connection.id, jobId: job.id, status: 'pending' });
    }

    return json({ error: "action must be 'start', 'link' or 'verify'." }, 400);
  } catch (error) {
    console.error('Error in connect-aws:', error);
    const message = error instanceof Error ? error.message : 'Unknown error occurred';
    return json({ error: message }, 500);
  }
});
