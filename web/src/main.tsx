import '@fontsource/albert-sans/latin-400.css';
import '@fontsource/albert-sans/latin-500.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/saira-condensed/latin-800.css';
import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { keepFresh } from './fresh.ts';

// Starts the service worker, which opens the app without a network and shows wicket alerts.
keepFresh();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
