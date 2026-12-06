import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { isApiError } from '@/services/apiClient';
import { AuthGate } from './AuthGate';
import { BackendWakeCard } from './BackendWakeCard';
import { useHtmlLang } from '@/i18n';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        retry: (count, err) => {
          // Never retry definitive client errors (403/404/409…); retry network/5xx twice.
          if (isApiError(err) && !err.retryable) return false;
          return count < 2;
        },
      },
      mutations: { retry: 0 },
    },
  });
}

/** Root component (mounted by main.tsx). */
export function App() {
  const [queryClient] = useState(createQueryClient);
  useHtmlLang();
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthGate />
      </BrowserRouter>
      <BackendWakeCard />
    </QueryClientProvider>
  );
}
