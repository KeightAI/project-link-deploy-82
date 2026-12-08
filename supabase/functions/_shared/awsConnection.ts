// Shared check for any edge function that queues a job which touches AWS
// (deploy-project today, the stub launcher later). The worker repeats the
// same check when it runs the job; this copy rejects bad requests early, with
// a 400, instead of failing minutes later in the worker.

// deno-lint-ignore no-explicit-any
type SupabaseServiceClient = any;

export type ConnectionCheck =
  | { ok: true; awsConnectionId: string | null }
  | { ok: false; error: string };

// Temporary fallback, matching the worker's flag of the same name: while
// 'true', a request without awsConnectionId deploys into the platform's own
// account, as before connections existed.
export function platformAccountDeploysAllowed(): boolean {
  return Deno.env.get('ALLOW_PLATFORM_ACCOUNT_DEPLOYS') === 'true';
}

export async function requireVerifiedConnection(
  supabase: SupabaseServiceClient,
  userId: string,
  awsConnectionId: unknown,
): Promise<ConnectionCheck> {
  if (awsConnectionId === undefined || awsConnectionId === null || awsConnectionId === '') {
    if (platformAccountDeploysAllowed()) {
      return { ok: true, awsConnectionId: null };
    }
    return { ok: false, error: 'awsConnectionId is required: connect your AWS account first.' };
  }
  if (typeof awsConnectionId !== 'string') {
    return { ok: false, error: 'awsConnectionId must be a string.' };
  }

  // Service-role client, so ownership is checked here explicitly rather than
  // relying on RLS. A connection owned by someone else gets the same answer
  // as a missing one, so IDs can't be probed.
  const { data, error } = await supabase
    .from('aws_connections')
    .select('id, status')
    .eq('id', awsConnectionId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) {
    return { ok: false, error: 'AWS connection not found.' };
  }
  if (data.status !== 'verified') {
    return { ok: false, error: `AWS connection is not verified (status: ${data.status}). Verify it before deploying.` };
  }
  return { ok: true, awsConnectionId: data.id };
}
