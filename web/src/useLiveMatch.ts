import { useEffect, useState, useSyncExternalStore } from 'react';
import { LiveMatch } from './live.ts';

const socketUrl = (matchId: string) => (since: number | null) => {
  const url = new URL('/ws', location.href);
  url.protocol = url.protocol.replace('http', 'ws');
  url.searchParams.set('matchId', matchId);
  if (since !== null) url.searchParams.set('since', String(since));
  return url.href;
};

export function useLiveMatch(matchId: string) {
  const [live] = useState(() => new LiveMatch({ url: socketUrl(matchId) }));
  useEffect(() => {
    const wake = () => document.visibilityState === 'visible' && live.retryNow();
    live.start();
    window.addEventListener('online', live.retryNow);
    document.addEventListener('visibilitychange', wake);
    return () => {
      live.stop();
      window.removeEventListener('online', live.retryNow);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [live]);
  return { view: useSyncExternalStore(live.subscribe, live.getView), retry: live.retryNow, hear: live.hear };
}
