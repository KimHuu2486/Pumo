/** Purpose: Render the Pumo application and initialize OAuth callback and UI preferences. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { captureSePayOAuthCallbackFromLocation } from './app/platform/sepay-oauth';
import { initializeUiPreferences } from './app/platform/ui-preferences';
import './styles/index.css';

captureSePayOAuthCallbackFromLocation();
initializeUiPreferences();

const container = document.getElementById('root');
if (!container) throw new Error('Application root is missing');
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
