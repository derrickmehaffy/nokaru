import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './styles.css';
import { StoreProvider } from './data/store';
import { router } from './router';
import { ThemeProvider } from './theme';
import { ToastProvider } from './ui/kit';

// Never render inside a frame: a meta CSP can't set frame-ancestors and GitHub Pages can't send
// X-Frame-Options, so the app refuses itself (clickjacking; Security review 2026-12-17).
const framed = (() => {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
})();

if (framed) {
  document.getElementById('root')!.textContent = 'Nokaru can’t be shown inside another page. Open it in its own tab.';
} else createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <StoreProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </StoreProvider>
    </ThemeProvider>
  </StrictMode>,
);
