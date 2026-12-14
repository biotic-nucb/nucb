import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { api, ApiError } from "../../lib/api.js";

export type AuthUser = {
  id: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
};

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  login(identifier: string, password: string): Promise<AuthUser>;
  signup(input: {
    displayName: string;
    email: string;
    password: string;
  }): Promise<AuthUser>;
  logout(): Promise<void>;
  refresh(): Promise<AuthUser | null>;
  acceptUser(user: AuthUser): void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  workspace = false,
}: {
  children: ReactNode;
  workspace?: boolean;
}) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const queryClient = useQueryClient();
  const accountId = useRef<string | null>(null);
  const acceptUser = (next: AuthUser | null) => {
    if (accountId.current !== (next?.id ?? null)) queryClient.clear();
    accountId.current = next?.id ?? null;
    setUser(next);
  };
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      const current = await api<AuthUser>("/auth/me");
      acceptUser(current);
      return current;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        acceptUser(null);
        return null;
      }
      throw error;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (workspace) {
      setLoading(false);
      return;
    }
    void refresh().catch(() => setLoading(false));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      async login(identifier, password) {
        const result = await api<AuthUser>("/auth/login", {
          method: "POST",
          body: JSON.stringify({ email: identifier, password }),
        });
        acceptUser(result);
        return result;
      },
      async signup(input) {
        const result = await api<AuthUser>("/auth/signup", {
          method: "POST",
          body: JSON.stringify(input),
        });
        acceptUser(result);
        return result;
      },
      async logout() {
        await api<void>("/auth/logout", { method: "POST" });
        acceptUser(null);
      },
      refresh,
      acceptUser,
    }),
    [loading, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
