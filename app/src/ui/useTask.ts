import { useRef, useState } from 'react';
import type { ApiError } from '../account/session.ts';

/** Something that takes a moment and can fail, one at a time. */
export function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const run = async (task: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError((err as ApiError).message);
    }
    running.current = false;
    setBusy(false);
  };
  return { busy, error, run };
}
