import { showQueryDevtools } from '../devtools';

describe('showQueryDevtools', () => {
  it('is off by default, even in development', () => {
    expect(showQueryDevtools({ DEV: true })).toBe(false);
  });

  it('is on in development when VITE_QUERY_DEVTOOLS is true', () => {
    expect(showQueryDevtools({ DEV: true, VITE_QUERY_DEVTOOLS: 'true' })).toBe(true);
  });

  it('stays off in a production build whatever the setting', () => {
    expect(showQueryDevtools({ DEV: false, VITE_QUERY_DEVTOOLS: 'true' })).toBe(false);
  });
});
