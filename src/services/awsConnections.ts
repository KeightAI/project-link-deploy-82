import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';

export type AwsConnection = Pick<
  Tables<'aws_connections'>,
  'id' | 'role_arn' | 'external_id' | 'region' | 'account_id' | 'status' | 'verified_at' | 'error' | 'created_at'
>;

export const AWS_REGIONS = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'sa-east-1',
  'eu-central-1', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-north-1', 'eu-south-1',
  'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2',
];

export const DEFAULT_AWS_REGION = 'eu-central-1';

export const ROLE_ARN_PATTERN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;

// A connection that has a role ARN but is still 'pending' is waiting for the
// worker's verify_aws job. One without a role ARN is an unfinished setup.
export const isVerifying = (c: AwsConnection) => c.status === 'pending' && !!c.role_arn;

// supabase.functions.invoke reports any non-2xx as a generic "Edge Function
// returned a non-2xx status code". The useful text is in the response body.
export async function edgeFunctionErrorMessage(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      if (body?.error) return String(body.error);
    } catch {
      // fall through to the generic message
    }
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}

async function callConnectAws<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('connect-aws', { body });
  if (error) throw new Error(await edgeFunctionErrorMessage(error));
  return data as T;
}

export async function listAwsConnections(): Promise<AwsConnection[]> {
  const { data, error } = await supabase
    .from('aws_connections')
    .select('id, role_arn, external_id, region, account_id, status, verified_at, error, created_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export type SetupLink = { connectionId: string; externalId: string; region: string; quickCreateUrl: string | null };

export const startAwsConnection = (region: string) =>
  callConnectAws<SetupLink>({ action: 'start', region });

export const getAwsSetupLink = (connectionId: string) =>
  callConnectAws<SetupLink>({ action: 'link', connectionId });

export const verifyAwsConnection = (connectionId: string, roleArn: string) =>
  callConnectAws<{ connectionId: string; jobId: string; status: string }>({ action: 'verify', connectionId, roleArn });

export async function deleteAwsConnection(connectionId: string): Promise<void> {
  const { error } = await supabase.from('aws_connections').delete().eq('id', connectionId);
  if (error) throw error;
}
