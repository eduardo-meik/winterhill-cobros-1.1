import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ResetPasswordPage } from '../ResetPasswordPage';

const mockGetSession = jest.fn();

jest.mock('../../../services/supabase', () => ({
  supabase: { auth: { getSession: (...args: unknown[]) => mockGetSession(...args) } },
}));

jest.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ updatePassword: jest.fn() }),
}));

jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: { error: jest.fn(), success: jest.fn() },
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/reset-password?code=auth-code']}>
      <Routes>
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/forgot-password" element={<p>Solicitar enlace</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ResetPasswordPage', () => {
  beforeEach(() => jest.clearAllMocks());

  it('muestra el formulario cuando el canje del código dejó una sesión', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { access_token: 'token-1' } }, error: null });
    renderPage();
    expect(await screen.findByText('Restablecer contraseña')).toBeInTheDocument();
  });

  it('vuelve a solicitar el enlace cuando no hay sesión (código expirado o abierto en otro navegador)', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    renderPage();
    expect(await screen.findByText('Solicitar enlace')).toBeInTheDocument();
    expect(screen.queryByText('Restablecer contraseña')).not.toBeInTheDocument();
  });
});
