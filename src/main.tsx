import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource/be-vietnam-pro/800.css';
import './styles/tokens.css';
import './styles/base.css'
import './ui/ui.css';
import { App } from './App';
import { I18nProvider } from './i18n/I18nProvider'
import { createApi } from './server/api'
import { LOCAL_MODE } from './server/mode'
import { SessionGate } from './server/session'

// A production build always signs in against the server; only test builds run without one (see vite.config.ts)
const api = LOCAL_MODE ? null : createApi();

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element #root not found');

createRoot(rootElement).render(
  <StrictMode>
    <I18nProvider>
      <SessionGate api={api}>
        <App />
      </SessionGate>
    </I18nProvider>
  </StrictMode>,
);
