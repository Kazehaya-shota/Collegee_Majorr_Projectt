import { auth, clerkClient } from '@clerk/nextjs/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

const TOP_COUNT = 6;
const headers = { 'Cache-Control': 'private, no-store' };
type Database = ReturnType<typeof createSupabaseAdminClient>;
type Score = { user_id: string; total_xp: number; level: number };

// Cache only public display names, never scores or the signed-in learner's rank.
// Keep a single batch per server instance so a reranking doesn't grow the cache.
let nameCache: { key: string; expires: number; names: Map<string, string> } | undefined;

async function displayNames(scores: Score[]) {
  const ids = scores.map(row => row.user_id).sort();
  const key = JSON.stringify(ids);
  if (nameCache?.key === key && nameCache.expires > Date.now()) return nameCache.names;

  try {
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ userId: ids, limit: ids.length });
    const names = new Map<string, string>();
    for (const person of data) {
      const first = person.firstName?.trim();
      const last = person.lastName?.trim().slice(0, 1);
      const name = first ? first + (last ? ' ' + last + '.' : '') : person.username?.trim();
      if (name) names.set(person.id, name);
    }
    nameCache = { key, names, expires: Date.now() + 300_000 };
    return names;
  } catch {
    // Clerk outages should not hide earned XP.
    console.warn('Leaderboard names unavailable');
    return nameCache?.names ?? new Map<string, string>();
  }
}

async function personalRank(db: Database, userId: string) {
  const { data: me, error } = await db.from('learner_stats')
    .select('user_id, total_xp, level').eq('user_id', userId).gt('total_xp', 0).maybeSingle();
  if (error) throw error;
  if (!me) return null;

  // Match the top-six tie breaker without downloading everyone else's scores.
  const countRows = () => db.from('learner_stats').select('user_id', { count: 'exact', head: true });
  const [higher, tiedBefore] = await Promise.all([
    countRows().gt('total_xp', me.total_xp),
    countRows().eq('total_xp', me.total_xp).lt('user_id', userId),
  ]);
  if (higher.error || tiedBefore.error) throw higher.error ?? tiedBefore.error;
  if (higher.count === null || tiedBefore.count === null) throw new Error('Missing rank counts');
  return { score: me as Score, rank: higher.count + tiedBefore.count + 1 };
}

export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Sign in to view rankings.' }, { status: 401, headers });

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.from('learner_stats')
      .select('user_id, total_xp, level').gt('total_xp', 0)
      .order('total_xp', { ascending: false }).order('user_id').limit(TOP_COUNT);
    if (error) throw error;
    const top: Score[] = data ?? [];
    if (!top.length) return Response.json({ entries: [] }, { headers });

    const outside = top.length === TOP_COUNT && !top.some(row => row.user_id === userId);
    const [names, personal] = await Promise.all([
      displayNames(top),
      outside ? personalRank(db, userId) : null,
    ]);
    const entries = top.map((row, index) => ({
      rank: index + 1,
      name: names.get(row.user_id) || 'Varen learner',
      level: row.level,
      xp: row.total_xp,
      isMe: row.user_id === userId,
    }));
    if (personal && personal.rank > TOP_COUNT) {
      entries.push({ rank: personal.rank, name: 'Your rank', level: personal.score.level, xp: personal.score.total_xp, isMe: true });
    }
    return Response.json({ entries }, { headers });
  } catch (error) {
    console.error('Global leaderboard unavailable', error);
    return Response.json({ error: 'Rankings temporarily unavailable.' }, { status: 503, headers });
  }
}
