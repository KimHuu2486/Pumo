/** Purpose: Render the Pumo application with compile-time isolation for Lab builds. */
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { captureSePayOAuthCallbackFromLocation } from './app/platform/sepay-oauth';
import { captureZaloOAuthCallbackFromLocation } from './app/platform/zalo-oauth';
import { initializeUiPreferences } from './app/platform/ui-preferences';
import './styles/index.css';

captureSePayOAuthCallbackFromLocation();
captureZaloOAuthCallbackFromLocation();
initializeUiPreferences();

if (
  import.meta.env.VITE_LAB_MODE !== 'true' &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  navigator.serviceWorker.controller
) {
  let reloading = false;
  navigator.serviceWorker.addEventListener(
    'controllerchange',
    /** Reload once when an active PWA service worker is replaced by a newer build. @returns Nothing. */ () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    },
  );
}

const Root =
  import.meta.env.VITE_LAB_MODE === 'true'
    ? lazy(
        /** Load the isolated Architecture Lab workbench. @returns Lab root module. */ () =>
          import('./lab/LabBootstrap'),
      )
    : null;

const container = document.getElementById('root');
if (!container) throw new Error('Application root is missing');
createRoot(container).render(
  <StrictMode>
    {Root ? (
      <Suspense fallback={null}>
        <Root />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
