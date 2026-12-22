import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './ui/install'; // listening from the start for the browser's offer to install
import { registerOfflineSupport } from './state/pwa';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void registerOfflineSupport();
