/** Purpose: Render the Pumo scaffold and initialize native mobile bridges when running inside Capacitor. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initializeNativeMobileShell } from './app/platform/native-bridge';
import { captureSePayOAuthCallbackFromLocation } from './app/platform/sepay-oauth';
import { initializeUiPreferences } from './app/platform/ui-preferences';
import './styles/index.css';

captureSePayOAuthCallbackFromLocation();
initializeUiPreferences();
initializeNativeMobileShell();

const container = document.getElementById('root');
if (!container) throw new Error('Application root is missing');
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
