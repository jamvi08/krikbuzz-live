import { useEffect, useRef, useState } from 'react';
import { hold } from './crowd.ts';

/**
 * Asking out loud. The browser turns speech into text and text into speech; our server only
 * ever sees the text, and answers it like any typed question.
 */

/** The part of the Web Speech API we use. TypeScript does not know it yet. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  /** Stops listening and uses what was heard. */
  stop(): void;
  /** Stops listening and forgets it. */
  abort(): void;
}

const LANGUAGE = 'en-IN'; // understands Indian names, and most Hinglish

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked for this page. You can allow it in your browser’s settings.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice needs a connection. Try again, or type your question.',
  'no-speech': 'Nothing was heard. Tap the microphone and try again.',
};

function recognizer(): (new () => Recognition) | undefined {
  if (typeof window === 'undefined') return undefined;
  const { SpeechRecognition, webkitSpeechRecognition } = window as unknown as Record<string, new () => Recognition>;
  return SpeechRecognition ?? webkitSpeechRecognition;
}

export const canListen = () => recognizer() !== undefined;

/** How a sentence should sound: a score of 87/4 is read as "87 for 4", not as a fraction. */
export const spoken = (text: string) => text.replace(/(\d+)\/(\d+)/g, '$1 for $2');

export function speak(text: string) {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(spoken(text));
  utterance.lang = LANGUAGE;
  speechSynthesis.cancel();
  if (text) {
    // Nobody can follow two voices at once. Some browsers never say that they are done.
    const release = hold();
    utterance.onend = utterance.onerror = release;
    setTimeout(release, 3000 + text.length * 100);
  }
  speechSynthesis.speak(utterance);
}

/** `heard` gets the whole sentence once the fan stops talking; `failed` gets a reason fit to show. */
export function useVoice(heard: (text: string) => void, failed: (reason: string) => void) {
  const [listening, setListening] = useState(false);
  /** What was understood so far. */
  const [words, setWords] = useState('');
  const current = useRef<Recognition | null>(null);
  /** Lets the stadium sound again: the microphone would hear the commentator too. */
  const release = useRef(() => {});

  const forget = () => {
    const recognition = current.current;
    if (!recognition) return;
    recognition.onresult = recognition.onerror = recognition.onend = null;
    recognition.abort();
    current.current = null;
    release.current();
  };
  useEffect(() => forget, []); // leaving the screen turns the microphone off

  const toggle = () => {
    if (current.current) return current.current.stop();
    // iPhones only let a page speak if it first did so during a tap. This also silences the last answer.
    speak('');
    const recognition = new (recognizer()!)();
    let said = '';
    let problem = PROBLEMS['no-speech']!;
    recognition.lang = LANGUAGE;
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      said = Array.from(results, (result) => result[0]!.transcript).join('');
      setWords(said);
    };
    recognition.onerror = ({ error }) => (problem = PROBLEMS[error] ?? 'Voice does not work here right now. Type your question instead.');
    recognition.onend = () => {
      current.current = null;
      release.current();
      setListening(false);
      if (said.trim()) heard(said.trim());
      else failed(problem);
    };
    failed('');
    setWords('');
    setListening(true);
    current.current = recognition;
    release.current = hold();
    recognition.start();
  };
  return { listening, words, toggle };
}
