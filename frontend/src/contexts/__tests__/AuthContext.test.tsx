import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { AuthProvider } from '../AuthContext';
import { useAuth } from '../useAuth';
import { queryClient } from '../../queryClient';
import { auth } from '../../api/client';

vi.mock('../../api/client', () => ({
  auth: {
    login: vi.fn(),
    getCurrentUser: vi.fn(),
    register: vi.fn(),
  },
}));

vi.mock('../useDevMode', () => ({
  useDevMode: () => ({ isDevMode: false }),
}));

const PREVIOUS_USERS_ITEMS = ['items', 'list', { page: 1 }];

function Consumer() {
  const { user, login, logout } = useAuth();
  return (
    <div>
      <span data-testid="user">{user?.username ?? 'none'}</span>
      <button type="button" onClick={() => void login('bob', 'pw')}>login</button>
      <button type="button" onClick={logout}>logout</button>
    </div>
  );
}

function renderAuth() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <Consumer />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('AuthProvider clears the previous user data', () => {
  let cacheDelete: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    queryClient.clear();
    queryClient.setQueryData(PREVIOUS_USERS_ITEMS, [{ name: "Alice's ring" }]);
    cacheDelete = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('caches', { delete: cacheDelete });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    queryClient.clear();
  });

  it('on logout', async () => {
    localStorage.setItem('whis_token', 'alice.jwt');
    (auth.getCurrentUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      username: 'alice',
    });
    renderAuth();
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('alice'));
    queryClient.setQueryData(PREVIOUS_USERS_ITEMS, [{ name: "Alice's ring" }]);

    await act(async () => {
      screen.getByText('logout').click();
    });

    expect(queryClient.getQueryData(PREVIOUS_USERS_ITEMS)).toBeUndefined();
    expect(cacheDelete).toHaveBeenCalledWith('api-cache');
  });

  it('on login, before the new user sees anything', async () => {
    // Covers the session-expiry path too: a 401 hard-redirects to /login
    // without going through logout(), leaving the offline API cache behind.
    (auth.login as ReturnType<typeof vi.fn>).mockResolvedValue({
      access_token: 'bob.jwt',
    });
    (auth.getCurrentUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      username: 'bob',
    });
    renderAuth();

    await act(async () => {
      screen.getByText('login').click();
    });

    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('bob'));
    expect(queryClient.getQueryData(PREVIOUS_USERS_ITEMS)).toBeUndefined();
    expect(cacheDelete).toHaveBeenCalledWith('api-cache');
  });

  it('still logs out when the browser has no Cache Storage', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('caches', undefined);
    localStorage.setItem('whis_token', 'alice.jwt');
    (auth.getCurrentUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      username: 'alice',
    });
    renderAuth();
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('alice'));

    await act(async () => {
      screen.getByText('logout').click();
    });

    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(queryClient.getQueryData(PREVIOUS_USERS_ITEMS)).toBeUndefined();
  });
});
