import '@fontsource-variable/archivo/wdth.css';
import './main.css';
import './app.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ThemeProvider } from './app/theme';
import { ToastProvider } from './components/ui/Toast';
import { SettingsProvider } from './state/settings';

// Providers in the kit's order: theme, preferences (here, settings), toasts, then the app.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <SettingsProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SettingsProvider>
    </ThemeProvider>
  </StrictMode>,
);
