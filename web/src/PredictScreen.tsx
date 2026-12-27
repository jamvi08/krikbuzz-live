import type { Fives } from './fives.ts';
import type { LiveView } from './live.ts';
import { Waiting } from './LiveScreen.tsx';
import { MyFive } from './MyFive.tsx';
import type { User } from './session.ts';

interface Props {
  view: LiveView;
  retry: () => void;
  user: User | null;
  fives: Fives;
}

export function PredictScreen({ view, retry, user, fives }: Props) {
  if (!view.match || !view.state) return <Waiting failures={view.failures} retry={retry} />;
  return (
    <>
      <MyFive view={view} user={user} fives={fives} />
      <p className="note no-money">Free to play. No money, no prizes.</p>
    </>
  );
}
