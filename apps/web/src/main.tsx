/** Purpose: Render the Pumo scaffold. Input: browser root element. Output: initial application screen. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
const container = document.getElementById('root');
if (!container) throw new Error('Application root is missing');
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
