import type { Player, Team } from '../types.ts';

/**
 * Teams to start from, so that a match can be set up in a minute. They are made up on purpose:
 * about real players an AI knows things that nobody told it here.
 */

const bat = (name: string): Player => ({ name, role: 'bat' });
const wk = (name: string): Player => ({ name, role: 'wk' });
const all = (name: string, bowls: 'pace' | 'spin'): Player => ({ name, role: 'all', bowls });
const bowl = (name: string, bowls: 'pace' | 'spin'): Player => ({ name, role: 'bowl', bowls });

export type Squad = Omit<Team, 'id'>;

export const SQUADS: Squad[] = [
  {
    name: 'Konkan Kraits',
    short: 'KOK',
    players: [
      bat('Ishaan Velkar'), bat('Rohan Naik'), bat('Advait Sawant'), wk('Yash Gokhale'), bat('Tanmay Parab'), all('Neel Kadam', 'pace'),
      all('Omkar Rane', 'spin'), bowl('Sahil Mhatre', 'pace'), bowl('Farhan Kazi', 'spin'), bowl('Jai Tandel', 'pace'), bowl('Kabir Dalvi', 'pace'),
    ],
  },
  {
    name: 'Deccan Dynamos',
    short: 'DEC',
    players: [
      bat('Aarush Bodhan'), bat('Manav Rathi'), wk('Nikhil Vemula'), bat('Devansh Kolli'), bat('Pranav Goud'), all('Tariq Ansari', 'spin'),
      all('Vikram Sagar', 'pace'), bowl('Zubin Shaikh', 'spin'), bowl('Harsha Mudigonda', 'pace'), bowl('Ritvik Alluri', 'pace'), bowl('Kiran Palnati', 'pace'),
    ],
  },
  {
    name: 'Kaveri Cranes',
    short: 'KAV',
    players: [
      bat('Arvind Selvam'), bat('Surya Manickam'), bat('Dinesh Pillai'), wk('Karthik Thevan'), bat('Joel Fernando'), all('Bala Murugesan', 'spin'),
      all('Gokul Anandan', 'pace'), bowl('Imran Sharief', 'pace'), bowl('Prakash Vaidyan', 'spin'), bowl('Naveen Kumaran', 'pace'), bowl('Sathya Ilango', 'pace'),
    ],
  },
  {
    name: 'Thar Falcons',
    short: 'THA',
    players: [
      bat('Udai Rathore'), bat('Lakshya Bhati'), wk('Mohit Solanki'), bat('Veer Shekhawat'), bat('Jatin Purohit'), all('Hemant Godara', 'pace'),
      all('Salman Khokhar', 'spin'), bowl('Bhanu Deora', 'pace'), bowl('Rajan Vyas', 'spin'), bowl('Dhruv Bishnoi', 'pace'), bowl('Moti Meghwal', 'pace'),
    ],
  },
  {
    name: 'Ganga Gliders',
    short: 'GAN',
    players: [
      bat('Anirban Tripathi'), bat('Samar Mishra'), bat('Rehan Siddiqui'), wk('Alok Dubey'), bat('Prateek Awasthi'), all('Vivek Nishad', 'spin'),
      all('Chandan Yadav', 'pace'), bowl('Faiz Qureshi', 'pace'), bowl('Mukul Pandit', 'spin'), bowl('Tarun Kashyap', 'pace'), bowl('Golu Maurya', 'pace'),
    ],
  },
  {
    name: 'Brahmaputra Rhinos',
    short: 'BRA',
    players: [
      bat('Bikram Gogoi'), bat('Partha Hazarika'), wk('Rituraj Kalita'), bat('Abhro Sengupta'), bat('Daniel Lyngdoh'), all('Mriganka Deka', 'pace'),
      all('Sourin Bagchi', 'spin'), bowl('Tenzin Bhutia', 'pace'), bowl('Nabin Chetia', 'spin'), bowl('Kaushik Phukan', 'pace'), bowl('Rubul Saikia', 'pace'),
    ],
  },
];

/** Eleven empty places, with the roles a side usually has. */
export const BLANK: Squad = {
  name: '',
  short: '',
  players: [bat(''), bat(''), bat(''), wk(''), bat(''), all('', 'pace'), all('', 'spin'), bowl('', 'pace'), bowl('', 'spin'), bowl('', 'pace'), bowl('', 'pace')],
};
