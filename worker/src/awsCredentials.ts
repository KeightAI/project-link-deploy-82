import { SupabaseClient } from '@supabase/supabase-js';
import { STSClient, AssumeRoleCommand, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { secrets } from './secrets';

export interface AwsConnection {
  id: string;
  user_id: string;
  role_arn: string | null;
  external_id: string;
  region: string;
  status: 'pending' | 'verified' | 'failed';
}

// The only AWS variables an SST child process gets. They are added on top of
// a process.env that no longer holds any platform secrets (see secrets.ts).
export type AwsChildEnv = {
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  AWS_SESSION_TOKEN?: string;
  AWS_REGION: string;
  AWS_DEFAULT_REGION: string;
};

// One hour: always allowed, because it is the default MaxSessionDuration of
// any role. Credentials are fetched again before every SST step (install,
// deploy, unlock), and no single step runs longer than 40 minutes.
const SESSION_DURATION_SECONDS = 3600;

const ROLE_ARN_PATTERN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@\/-]{1,512}$/;

function platformStsClient(region: string): STSClient {
  if (!secrets.platformAws) {
    throw new Error('Platform AWS credentials are not configured on the worker (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY).');
  }
  // Credentials are passed explicitly: the default provider chain would look
  // in process.env, which secrets.ts has already emptied.
  return new STSClient({ region, credentials: secrets.platformAws });
}

export async function loadConnection(supabase: SupabaseClient, connectionId: string): Promise<AwsConnection> {
  const { data, error } = await supabase
    .from('aws_connections')
    .select('id, user_id, role_arn, external_id, region, status')
    .eq('id', connectionId)
    .single();
  if (error || !data) {
    throw new Error(`AWS connection ${connectionId} not found`);
  }
  return data as AwsConnection;
}

async function assumeConnectionRole(connection: AwsConnection, sessionName: string) {
  if (!connection.role_arn || !ROLE_ARN_PATTERN.test(connection.role_arn)) {
    throw new Error('The role ARN is missing or not a valid IAM role ARN (expected arn:aws:iam::<12-digit account>:role/<name>).');
  }
  const sts = platformStsClient(connection.region);
  const result = await sts.send(new AssumeRoleCommand({
    RoleArn: connection.role_arn,
    ExternalId: connection.external_id,
    RoleSessionName: sessionName.replace(/[^\w+=,.@-]/g, '-').slice(0, 64),
    DurationSeconds: SESSION_DURATION_SECONDS,
  }));
  const creds = result.Credentials;
  if (!creds?.AccessKeyId || !creds.SecretAccessKey || !creds.SessionToken) {
    throw new Error('AWS returned no credentials for the role.');
  }
  return {
    accessKeyId: creds.AccessKeyId,
    secretAccessKey: creds.SecretAccessKey,
    sessionToken: creds.SessionToken,
  };
}

// Turns STS errors into text a user can act on. AWS deliberately returns the
// same AccessDenied for "role doesn't exist", "role doesn't trust us" and
// "wrong ExternalId", so those can only be listed together.
export function describeAssumeRoleError(error: any): string {
  const name: string = error?.name || error?.Code || '';
  const message: string = error?.message || String(error);
  if (/not a valid IAM role ARN|role ARN is missing/.test(message)) {
    return message;
  }
  if (name === 'AccessDenied' || /AccessDenied|not authorized to perform: sts:AssumeRole/i.test(message)) {
    return 'AWS refused to let Keight AI assume this role. Check that: the role ARN is correct and the role exists; '
      + 'the role trusts the Keight AI account (the CloudFormation stack from the connect link sets this up); '
      + 'and the stack was created with this connection\'s ExternalId (a stack from an older connect link has a different one).';
  }
  if (name === 'RegionDisabledException' || /RegionDisabled/i.test(message)) {
    return `STS is not enabled for this connection's region in the AWS account. Enable the region, or choose another one. (${message})`;
  }
  if (/DurationSeconds|MaxSessionDuration/i.test(message)) {
    return 'The role\'s maximum session duration is below 1 hour. Re-create the role from the connect link, or raise its MaxSessionDuration.';
  }
  return `Could not assume the role: ${message}`;
}

// AWS environment for an SST child process of one job.
//  - Job with a connection: temporary credentials for the customer's role.
//    The connection must belong to the job's user and be verified.
//  - Job without one: the platform's own account, only while the
//    ALLOW_PLATFORM_ACCOUNT_DEPLOYS fallback is on. Otherwise the job fails.
export async function awsEnvForJob(
  supabase: SupabaseClient,
  job: { id: string; user_id: string | null; aws_connection_id: string | null },
): Promise<{ env: AwsChildEnv; description: string }> {
  if (job.aws_connection_id) {
    const connection = await loadConnection(supabase, job.aws_connection_id);
    if (connection.user_id !== job.user_id) {
      throw new Error('This AWS connection belongs to another user.');
    }
    if (connection.status !== 'verified') {
      throw new Error(`This AWS connection is not verified (status: ${connection.status}). Verify it before deploying.`);
    }
    let creds;
    try {
      creds = await assumeConnectionRole(connection, `keight-${job.id}`);
    } catch (error) {
      throw new Error(describeAssumeRoleError(error));
    }
    return {
      env: {
        AWS_ACCESS_KEY_ID: creds.accessKeyId,
        AWS_SECRET_ACCESS_KEY: creds.secretAccessKey,
        AWS_SESSION_TOKEN: creds.sessionToken,
        AWS_REGION: connection.region,
        AWS_DEFAULT_REGION: connection.region,
      },
      description: `customer role ${connection.role_arn} (region ${connection.region})`,
    };
  }

  if (!secrets.allowPlatformAccountDeploys) {
    throw new Error('No AWS connection on this deployment. Connect your AWS account and deploy again.');
  }
  if (!secrets.platformAws) {
    throw new Error('Platform AWS credentials are not configured on the worker.');
  }
  return {
    env: {
      AWS_ACCESS_KEY_ID: secrets.platformAws.accessKeyId,
      AWS_SECRET_ACCESS_KEY: secrets.platformAws.secretAccessKey,
      ...(secrets.platformAws.sessionToken ? { AWS_SESSION_TOKEN: secrets.platformAws.sessionToken } : {}),
      AWS_REGION: secrets.platformAwsRegion,
      AWS_DEFAULT_REGION: secrets.platformAwsRegion,
    },
    description: `platform account (ALLOW_PLATFORM_ACCOUNT_DEPLOYS fallback, region ${secrets.platformAwsRegion})`,
  };
}

// verify_aws job: assume the role with its ExternalId, then ask AWS who we
// are. Success proves the trust policy, the ExternalId and the role all work.
export async function verifyConnection(
  connection: AwsConnection,
  jobId: string,
): Promise<{ ok: true; accountId: string } | { ok: false; error: string }> {
  try {
    const creds = await assumeConnectionRole(connection, `keight-verify-${jobId}`);
    const sts = new STSClient({ region: connection.region, credentials: creds });
    const identity = await sts.send(new GetCallerIdentityCommand({}));
    if (!identity.Account) {
      return { ok: false, error: 'AWS did not return an account ID for the role.' };
    }
    return { ok: true, accountId: identity.Account };
  } catch (error) {
    return { ok: false, error: describeAssumeRoleError(error) };
  }
}
