import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './ui/install'; // listening from the start for the browser's offer to install
import { registerOfflineSupport } from './state/pwa';
import { startNaturalVoice } from './state/voice';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void registerOfflineSupport();
// Once the board is up: talking comes first, and the device's own voice can speak until this is ready.
setTimeout(() => void startNaturalVoice(), 300);
