import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app';
import './index.css';

const queryClient = new QueryClient();

console.log('[boot] env', import.meta.env);

if (import.meta.env.VITE_DEBUG === 'true') {
  (window as unknown as { __queryClient: QueryClient }).__queryClient = queryClient;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
