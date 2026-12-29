'use client';

import { useEffect, useState } from 'react';

type Entry = { rank: number; name: string; level: number; xp: number; isMe: boolean };
const REFRESH_MS = 10_000;

export function GlobalLeaderboard() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let pending: AbortController | undefined;

    async function refresh() {
      if (document.hidden || pending) return;
      pending = new AbortController();
      const controller = pending;
      const timeout = window.setTimeout(() => controller.abort(), 9_000);
      try {
        const response = await fetch('/api/leaderboard', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Leaderboard unavailable');
        const data = await response.json();
        if (!Array.isArray(data.entries)) throw new Error('Invalid leaderboard');
        if (active) {
          setEntries(data.entries);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
        pending = undefined;
      }
    }

    void refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const loading = !entries && !failed;
  return <article className="app-leaderboard-card" aria-label="Global XP leaderboard" aria-busy={loading}>
    <header>
      <div>
        <p>GLOBAL LEADERBOARD</p>
        <h2>Learning leaders.</h2>
      </div>
      <span role="status">{failed ? 'RETRYING…' : loading ? 'LOADING' : 'LIVE · 10s'}</span>
    </header>
    {loading ? <div className="leaderboard-loading-lines"><i /><i /><i /></div>
      : entries?.length ? <ol>
        {entries.map(({ rank, name, xp, level, isMe }) => (
          <li key={rank} value={rank} className={`leaderboard-entry ${rank <= 3 ? 'rank-' + rank : 'rank-standard'}${isMe ? ' is-current-user' : ''}`}>
            <span className="leaderboard-place">{rank}</span>
            <span className="leaderboard-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
            <div><strong><span>{name}</span>{isMe && rank <= 6 && <small>You</small>}</strong><span>Level {level}</span></div>
            <b>{xp.toLocaleString()} <small>XP</small></b>
          </li>
        ))}
      </ol> : <div className="app-leaderboard-empty">
        <span aria-hidden="true">♛</span>
        {failed
          ? <div><strong>Rankings are temporarily unavailable.</strong><p>We’ll retry automatically in a few seconds.</p></div>
          : <div><strong>No XP recorded yet.</strong><p>Complete a lesson to take the first spot.</p></div>}
      </div>}
  </article>;
}
