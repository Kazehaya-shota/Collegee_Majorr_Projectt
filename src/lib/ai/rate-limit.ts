import { createSupabaseAdminClient } from '@/lib/supabase/admin';

type AiAction = 'course_generation' | 'course_refinement';

const LIMITS: Record<AiAction, { maxRequests: number; windowSeconds: number }> = {
  course_generation: { maxRequests: 8, windowSeconds: 60 * 60 },
  course_refinement: { maxRequests: 16, windowSeconds: 60 * 60 },
};

export class AiRateLimitSetupError extends Error {
  constructor(message = 'AI request limits are not configured. Run the AI request limits SQL migration first.') {
    super(message);
  }
}

function configuredProjectHint() {
  try {
    const hostname = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').hostname;
    const projectRef = hostname.split('.')[0];
    return projectRef ? ` The deployment is currently using Supabase project “${projectRef}”.` : '';
  } catch {
    return '';
  }
}

export async function consumeAiRequest(userId: string, action: AiAction) {
  const limit = LIMITS[action];
  let supabase: ReturnType<typeof createSupabaseAdminClient>;
  try {
    supabase = createSupabaseAdminClient();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Supabase is not configured')) {
      throw new AiRateLimitSetupError('Varen cannot reach its Supabase server connection. Add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY to Vercel’s Production environment variables, then redeploy.');
    }
    throw error;
  }

  // A new Clerk user may generate their first course before any other feature has
  // created the matching application profile. The rate-limit row references that
  // profile, so establish it before asking Supabase to record the AI request.
  const { error: profileError } = await supabase
    .from('profiles')
    .upsert({ clerk_user_id: userId }, { onConflict: 'clerk_user_id' });
  if (profileError) {
    console.error('AI request profile setup failed', { code: profileError.code, message: profileError.message });
    throw new AiRateLimitSetupError('Varen could not prepare your learner profile for this AI request. Please try again.');
  }

  const { data, error } = await supabase.rpc('consume_ai_request', {
    p_user_id: userId,
    p_action: action,
    p_max_requests: limit.maxRequests,
    p_window_seconds: limit.windowSeconds,
  });

  if (error) {
    console.error('AI request limit check failed', { code: error.code, message: error.message });
    const message = error.message.toLowerCase();
    if (error.code === 'PGRST202' || error.code === '42883' || message.includes('could not find the function') || message.includes('does not exist')) {
      throw new AiRateLimitSetupError(`The AI request-limit function is missing from Vercel’s configured Supabase project. Run 0009_ai_request_limits.sql in that exact project.${configuredProjectHint()}`);
    }
    if (error.code === '42501' || message.includes('permission denied')) {
      throw new AiRateLimitSetupError('Varen cannot access its AI request-limit service. Replace SUPABASE_SECRET_KEY in Vercel with the current server-only sb_secret key for the connected Supabase project, then redeploy.');
    }
    if (error.code === 'PGRST301' || error.code === '401' || message.includes('invalid api key') || message.includes('jwt')) {
      throw new AiRateLimitSetupError('Varen’s Supabase server key is invalid or outdated. Replace SUPABASE_SECRET_KEY in Vercel with the current sb_secret key for the connected Supabase project, then redeploy.');
    }
    throw new AiRateLimitSetupError(`Varen could not verify AI request limits. Confirm that Vercel’s Supabase URL and server key belong to the same active project.${configuredProjectHint()}`);
  }

  if (typeof data !== 'boolean') {
    console.error('AI request limit check returned an invalid result', data);
    throw new AiRateLimitSetupError('Varen received an invalid response from its AI request-limit service. Please try again shortly.');
  }
  return data;
}

export function aiRateLimitMessage(action: AiAction) {
  return action === 'course_generation'
    ? 'You have reached the course-generation limit for this hour. Please try again shortly.'
    : 'You have reached the course-editing limit for this hour. Please try again shortly.';
}
