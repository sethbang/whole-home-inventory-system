import type { AxiosAdapter } from 'axios';

import { apiClient } from '../http';
import { ApiError } from '../errors';

const reject401: AxiosAdapter = (config) =>
  Promise.reject(
    Object.assign(new Error('Unauthorized'), {
      isAxiosError: true,
      config,
      response: {
        status: 401,
        statusText: 'Unauthorized',
        data: { detail: 'Could not validate credentials' },
        headers: {},
        config,
      },
    }),
  );

describe('apiClient 401 handling', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    localStorage.clear();
    // jsdom doesn't implement navigation; capture the redirect instead.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, href: '/' },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('turns dev mode off when the backend rejects dev_token', async () => {
    // Regression: frontend dev mode on + backend BYPASS_AUTH=false left the
    // user in a loop where every reload re-seeded dev_token and the login
    // form short-circuited without contacting the server.
    localStorage.setItem('whis_dev_mode', 'true');
    localStorage.setItem('whis_token', 'dev_token');

    await expect(
      apiClient.get('/api/items', { adapter: reject401 }),
    ).rejects.toBeInstanceOf(ApiError);

    expect(localStorage.getItem('whis_dev_mode')).toBe('false');
    expect(localStorage.getItem('whis_token')).toBeNull();
    expect(window.location.href).toBe('/login');
  });

  it('leaves dev mode alone when a real token is rejected', async () => {
    localStorage.setItem('whis_dev_mode', 'true');
    localStorage.setItem('whis_token', 'expired.jwt.value');

    await expect(
      apiClient.get('/api/items', { adapter: reject401 }),
    ).rejects.toBeInstanceOf(ApiError);

    expect(localStorage.getItem('whis_dev_mode')).toBe('true');
    expect(localStorage.getItem('whis_token')).toBeNull();
    expect(window.location.href).toBe('/login');
  });

  it('does not redirect when the login request itself is rejected', async () => {
    // Regression: a wrong password returned 401 from /api/token, the
    // interceptor hard-navigated to /login, and the page reload wiped the
    // "Incorrect username or password" message Login.tsx tried to show.
    await expect(
      apiClient.post('/api/token', 'username=a&password=b', { adapter: reject401 }),
    ).rejects.toMatchObject({ statusCode: 401, detail: 'Could not validate credentials' });

    expect(window.location.href).toBe('/');
  });
});
