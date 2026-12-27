import { useSyncExternalStore } from 'react';

/** Where the layout changes. The same widths are in styles/, where they cannot have a name. */
export const WIDE = { score: '(min-width: 60rem)', three: '(min-width: 80rem)' } as const;

/** Whether the window is that wide now. For what a phone should not even draw; the rest is CSS. */
export function useWide(which: keyof typeof WIDE): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = matchMedia(WIDE[which]);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => matchMedia(WIDE[which]).matches,
    () => false,
  );
}
