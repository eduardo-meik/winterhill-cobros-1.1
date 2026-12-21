// @jest-environment jsdom
import { render, waitFor, act, fireEvent } from '@testing-library/react';
import toast from 'react-hot-toast';
import { AuthProvider, useAuth } from '../AuthContext';

const SESSION = { access_token: 'token-1', user: { id: 'u1' } };
const USER = { id: 'u1', email: 'staff@colegio.cl', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };

const mockGetSession = jest.fn();
const mockGetUser = jest.fn();
const mockOnAuthStateChange = jest.fn();
const mockResetPasswordForEmail = jest.fn();
const mockSingle = jest.fn();
let navigateMock = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return { ...actual, useNavigate: () => navigateMock };
});

jest.mock('../../services/supabase', () => {
  const builder = { select: () => builder, eq: () => builder, single: (...args) => mockSingle(...args) };
  return {
    supabase: {
      auth: {
        getSession: (...args) => mockGetSession(...args),
        getUser: (...args) => mockGetUser(...args),
        onAuthStateChange: (...args) => mockOnAuthStateChange(...args),
        resetPasswordForEmail: (...args) => mockResetPasswordForEmail(...args),
      },
      from: () => builder,
    },
    signInWithGoogle: jest.fn(),
    authRedirectUrl: (path) => `https://app.example.test${path}`,
  };
});

jest.mock('../../services/logger', () => ({
  __esModule: true,
  default: { getInstance: () => ({ log: jest.fn() }) },
}));

jest.mock('../../hooks/useIdleSessionTimeout', () => ({ useIdleSessionTimeout: jest.fn() }));
jest.mock('../../services/matricula', () => ({ clearGuardianCaches: jest.fn() }));
jest.mock('../../utils/friendlyError', () => ({ friendlyError: (_e, fallback) => fallback }));

function Probe() {
  const { user, loading } = useAuth();
  return <span data-testid="who">{loading ? 'loading' : `${user?.role}:${user?.profile}`}</span>;
}

describe('AuthProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    navigateMock = jest.fn();
    mockGetSession.mockResolvedValue({ data: { session: SESSION }, error: null });
    mockGetUser.mockResolvedValue({ data: { user: USER }, error: null });
    mockSingle.mockResolvedValue({ data: { role: 'admin' }, error: null });
    // onAuthStateChange emite INITIAL_SESSION al suscribirse, como supabase-js.
    mockOnAuthStateChange.mockImplementation((callback) => {
      callback('INITIAL_SESSION', SESSION);
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
  });

  it('valida la sesión y el rol una sola vez y no lo repite cuando el router cambia navigate', async () => {
    const { getByTestId, rerender } = render(<AuthProvider><Probe /></AuthProvider>);

    await waitFor(() => expect(getByTestId('who').textContent).toBe('admin:ADMIN'));
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockSingle).toHaveBeenCalledTimes(1);

    // React Router entrega una función navigate nueva en cada cambio de ruta.
    navigateMock = jest.fn();
    rerender(<AuthProvider><Probe /></AuthProvider>);
    await act(async () => { await Promise.resolve(); });

    expect(mockOnAuthStateChange).toHaveBeenCalledTimes(1);
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockSingle).toHaveBeenCalledTimes(1);
  });

  it('solicita la recuperación directo a Supabase Auth con el redirect de la app', async () => {
    mockResetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    function ResetProbe() {
      const { resetPassword } = useAuth();
      return <button onClick={() => resetPassword('familia@colegio.cl')}>recuperar</button>;
    }
    const { getByText } = render(<AuthProvider><ResetProbe /></AuthProvider>);

    fireEvent.click(getByText('recuperar'));

    await waitFor(() => expect(mockResetPasswordForEmail).toHaveBeenCalledWith('familia@colegio.cl', {
      redirectTo: 'https://app.example.test/reset-password',
    }));
  });

  it('muestra un aviso cuando Supabase rechaza el envío', async () => {
    mockResetPasswordForEmail.mockResolvedValue({ data: null, error: new Error('Email address not authorized') });
    const errorSpy = jest.spyOn(toast, 'error');
    function ResetProbe() {
      const { resetPassword } = useAuth();
      return <button onClick={() => resetPassword('familia@colegio.cl')}>recuperar</button>;
    }
    const { getByText } = render(<AuthProvider><ResetProbe /></AuthProvider>);

    fireEvent.click(getByText('recuperar'));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('No se pudo enviar el correo')));
    errorSpy.mockRestore();
  });
});
