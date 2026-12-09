import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';

import { showQueryDevtools } from './lib/devtools';
import { queryClient } from './queryClient';
import { router } from './router';

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      {showQueryDevtools(import.meta.env) && <ReactQueryDevtools />}
    </QueryClientProvider>
  );
}

export default App;
