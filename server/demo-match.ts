import type { MatchInfo, Player } from '../shared/types.ts';

const bat = (name: string): Player => ({ name, role: 'bat' });
const wk = (name: string): Player => ({ name, role: 'wk' });
const all = (name: string, bowls: 'pace' | 'spin'): Player => ({ name, role: 'all', bowls });
const bowl = (name: string, bowls: 'pace' | 'spin'): Player => ({ name, role: 'bowl', bowls });

/**
 * Fictional on purpose. With real players an LLM can leak career stats from its
 * training data; it knows nothing about these names except what we tell it.
 * Each side needs at least 6 bowlers so the 4-over limit can never leave us stuck.
 */
export const demoMatch: MatchInfo = {
  id: 'demo',
  title: 'Konkan Kraits vs Deccan Dynamos',
  venue: 'Sahyadri Stadium',
  overs: 20,
  teams: [
    {
      id: 'kok',
      name: 'Konkan Kraits',
      short: 'KOK',
      players: [
        bat('Ishaan Velkar'),
        bat('Rohan Naik'),
        bat('Advait Sawant'),
        wk('Yash Gokhale'),
        bat('Tanmay Parab'),
        all('Neel Kadam', 'pace'),
        all('Omkar Rane', 'spin'),
        bowl('Sahil Mhatre', 'pace'),
        bowl('Farhan Kazi', 'spin'),
        bowl('Jai Tandel', 'pace'),
        bowl('Kabir Dalvi', 'pace'),
      ],
    },
    {
      id: 'dec',
      name: 'Deccan Dynamos',
      short: 'DEC',
      players: [
        bat('Aarush Bodhan'),
        bat('Manav Rathi'),
        wk('Nikhil Vemula'),
        bat('Devansh Kolli'),
        bat('Pranav Goud'),
        all('Tariq Ansari', 'spin'),
        all('Vikram Sagar', 'pace'),
        bowl('Zubin Shaikh', 'spin'),
        bowl('Harsha Mudigonda', 'pace'),
        bowl('Ritvik Alluri', 'pace'),
        bowl('Kiran Palnati', 'pace'),
      ],
    },
  ],
};
