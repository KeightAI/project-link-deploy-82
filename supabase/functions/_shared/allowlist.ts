// Invite-only gate for edge functions. Every function that spends money (Z.ai
// tokens, AWS deploys) or reads user repos must call one of these: Supabase's
// own JWT check accepts the public anon key, which ships in the frontend, so
// without this anyone could call the functions directly.
//
// Uses plain fetch, not supabase-js: generate-infrastructure can't load
// supabase-js in the edge runtime (its realtime/ws dependency breaks there).

const SUPABASE_URL = () => Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON_KEY = () => Deno.env.get('SUPABASE_ANON_KEY') ?? '';

export const NOT_INVITED_MESSAGE = 'Keight AI is invite-only for now. Ask the team to add your email.';

// True if the email is on public.allowed_emails. Fails closed: any error
// (missing table, network) means "not allowed".
export async function isEmailAllowed(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  try {
    const response = await fetch(`${SUPABASE_URL()}/rest/v1/rpc/is_email_allowed`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_ROLE_KEY(),
        Authorization: `Bearer ${SERVICE_ROLE_KEY()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ check_email: email }),
    });
    if (!response.ok) {
      console.error('Allowlist check failed:', response.status, await response.text());
      return false;
    }
    return (await response.json()) === true;
  } catch (error) {
    console.error('Allowlist check failed:', error);
    return false;
  }
}

// Resolves the signed-in user from the request's JWT and checks the
// allowlist. Returns the user, or a ready 401/403 response to send back.
export async function requireAllowedUser(
  req: Request,
  corsHeaders: Record<string, string>,
): Promise<{ ok: true; user: { id: string; email: string } } | { ok: false; response: Response }> {
  const deny = (status: number, error: string) => ({
    ok: false as const,
    response: new Response(JSON.stringify({ error }), {
      status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    }),
  });

  const authorization = req.headers.get('Authorization');
  if (!authorization) return deny(401, 'Authentication error: Missing authorization header.');

  // The anon key is also a valid JWT, but /auth/v1/user only answers for a
  // real signed-in user.
  let user: { id?: string; email?: string } | null = null;
  try {
    const userResponse = await fetch(`${SUPABASE_URL()}/auth/v1/user`, {
      headers: { apikey: ANON_KEY(), Authorization: authorization },
    });
    if (!userResponse.ok) return deny(401, 'Authentication error: Could not get user.');
    user = await userResponse.json();
  } catch (error) {
    console.error('User lookup failed:', error);
    return deny(401, 'Authentication error: Could not get user.');
  }
  if (!user?.id) return deny(401, 'Authentication error: Could not get user.');

  if (!(await isEmailAllowed(user?.email))) return deny(403, NOT_INVITED_MESSAGE);
  return { ok: true, user: { id: user.id, email: user.email ?? "" } };
}
