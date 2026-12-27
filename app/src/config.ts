/** The server. For a server of your own: EXPO_PUBLIC_API_URL=http://localhost:8095 npx expo run:android */
export const API = (process.env.EXPO_PUBLIC_API_URL ?? 'https://hyperfluid.live').replace(/\/$/, '');

export const socketUrl = (matchId: string, since: number | null) =>
  `${API.replace(/^http/, 'ws')}/ws?matchId=${encodeURIComponent(matchId)}${since === null ? '' : `&since=${since}`}`;
