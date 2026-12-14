import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getAuthToken, setAuthToken } from '@/lib/api';
import type { PortfolioListItem, UserDto } from '@/types/api';

interface AuthContextValue {
  user: UserDto | null;
  portfolios: PortfolioListItem[];
  activePortfolioId: string | null;
  setActivePortfolioId: (id: string) => void;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<void>;
  logout: () => void;
  refreshPortfolios: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const ACTIVE_PORTFOLIO_KEY = 'artha_ledger_active_portfolio';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDto | null>(null);
  const [portfolios, setPortfolios] = useState<PortfolioListItem[]>([]);
  const [activePortfolioId, setActivePortfolioIdState] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_PORTFOLIO_KEY),
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const setActivePortfolioId = (id: string) => {
    localStorage.setItem(ACTIVE_PORTFOLIO_KEY, id);
    setActivePortfolioIdState(id);
  };

  const refreshPortfolios = async () => {
    const res = await api.get<{ portfolios: PortfolioListItem[] }>('/portfolios');
    const list = res.data.portfolios;
    setPortfolios(list);
    if (list.length > 0) {
      const saved = localStorage.getItem(ACTIVE_PORTFOLIO_KEY);
      const valid = list.find((p) => p.id === saved);
      setActivePortfolioId(valid ? valid.id : list[0].id);
    }
  };

  useEffect(() => {
    const bootstrap = async () => {
      const token = getAuthToken();
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        const meRes = await api.get<{ user: UserDto }>('/auth/me');
        setUser(meRes.data.user);
        await refreshPortfolios();
      } catch {
        setAuthToken(null);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };
    void bootstrap();
  }, []);

  const login = async (email: string, password: string) => {
    const res = await api.post<{ token: string; user: UserDto }>('/auth/login', {
      email,
      password,
    });
    setAuthToken(res.data.token);
    setUser(res.data.user);
    await refreshPortfolios();
  };

  const register = async (email: string, password: string, name?: string) => {
    const res = await api.post<{ token: string; user: UserDto; defaultPortfolioId: string | null }>(
      '/auth/register',
      { email, password, name },
    );
    setAuthToken(res.data.token);
    setUser(res.data.user);
    if (res.data.defaultPortfolioId) {
      setActivePortfolioId(res.data.defaultPortfolioId);
    }
    await refreshPortfolios();
  };

  const logout = () => {
    setAuthToken(null);
    localStorage.removeItem(ACTIVE_PORTFOLIO_KEY);
    setUser(null);
    setPortfolios([]);
    setActivePortfolioIdState(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        portfolios,
        activePortfolioId,
        setActivePortfolioId,
        isLoading,
        login,
        register,
        logout,
        refreshPortfolios,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
