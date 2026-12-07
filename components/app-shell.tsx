"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gamepad2, History, Home, Settings, Users } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
const navItems = [
  { href: "/", label: "Главная", icon: Home },
  { href: "/friends", label: "Друзья", icon: Users },
  { href: "/history", label: "История", icon: History },
  { href: "/profile", label: "Профиль", icon: Gamepad2 },
  { href: "/settings", label: "Настройки", icon: Settings },
];

type TelegramUser = {
  id?: number | string;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
};

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

const AuthContext = createContext<{
  status: AuthStatus;
  error: string | null;
}>({ status: "loading", error: null });

export function useAppAuth() {
  return useContext(AuthContext);
}

async function getApiError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;
  return data?.error || fallback;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function authenticate() {
      let stage = "sdk_import";

      try {
        const { default: WebApp } = await import("@twa-dev/sdk");
        stage = "sdk_initialization";
        WebApp.ready();
        const initData = WebApp.initData;

        if (initData) {
          WebApp.expand();
          WebApp.setHeaderColor("#09090b");
          WebApp.setBackgroundColor("#09090b");

          stage = "telegram_auth_request";
          const response = await fetch("/api/auth/telegram", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ initData }),
          });
          if (!response.ok) {
            console.warn("[auth] Telegram auth endpoint returned an error.", {
              status: response.status,
            });
            throw new Error(
              await getApiError(response, "Не удалось войти через Telegram."),
            );
          }
        } else if (process.env.NODE_ENV !== "production") {
          stage = "development_auth_request";
          const response = await fetch("/api/auth/dev", {
            method: "POST",
            credentials: "same-origin",
          });
          if (!response.ok) {
            throw new Error(
              await getApiError(response, "Не удалось создать dev-сессию."),
            );
          }
        } else {
          console.warn("[auth] Telegram initData is unavailable.", {
            reason: "missing_init_data",
            platform: WebApp.platform || "unknown",
            sdkVersion: WebApp.version || "unknown",
            hasTelegramWebviewProxy: "TelegramWebviewProxy" in window,
          });
          throw new Error(
            "Не получены данные Telegram. Откройте D3cka через Telegram.",
          );
        }

        stage = "session_check";
        const sessionResponse = await fetch("/api/auth/me", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!sessionResponse.ok) {
          throw new Error(
            await getApiError(
              sessionResponse,
              "Не удалось проверить сессию пользователя.",
            ),
          );
        }

        const sessionData = (await sessionResponse.json()) as {
          user?: {
            id: string;
            firstName: string;
            lastName: string;
            username: string | null;
            photoUrl: string | null;
          } | null;
        };
        if (!sessionData.user) {
          throw new Error("Сервер не подтвердил сессию. Попробуйте войти снова.");
        }

        if (!cancelled) {
          setTelegramUser({
            id: sessionData.user.id,
            first_name: sessionData.user.firstName,
            last_name: sessionData.user.lastName,
            username: sessionData.user.username || undefined,
            photo_url: sessionData.user.photoUrl || undefined,
          });
          setAuthError(null);
          setAuthStatus("authenticated");
        }
      } catch (reason) {
        console.error("[auth] Authentication flow failed.", {
          stage,
          errorName:
            reason instanceof Error &&
            /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(reason.name)
              ? reason.name
              : "UnknownError",
        });
        if (!cancelled) {
          setAuthError(
            reason instanceof Error
              ? reason.message
              : "Не удалось выполнить авторизацию.",
          );
          setAuthStatus("unauthenticated");
        }
      }
    }

    void authenticate();
    return () => {
      cancelled = true;
    };
  }, []);

  const displayName =
    [telegramUser?.first_name, telegramUser?.last_name].filter(Boolean).join(" ") ||
    "Игрок";

  return (
    <AuthContext.Provider value={{ status: authStatus, error: authError }}>
      <div className="app-shell">
        <aside className="sidebar">
          <Link className="brand" href="/" aria-label="D3cka — главная">
            <span className="brand-mark">D3</span>
            <span className="brand-name">cka</span>
          </Link>

          <nav className="side-nav" aria-label="Основная навигация">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href ||
                (item.href !== "/" && pathname.startsWith(item.href));

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`nav-link ${active ? "active" : ""}`}
                >
                  <Icon size={20} strokeWidth={2} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <Link href="/profile" className="mini-profile">
            {telegramUser?.photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={telegramUser.photo_url} alt="" />
            ) : (
              <span className="avatar-fallback">{displayName[0]}</span>
            )}
            <span className="mini-profile-copy">
              <strong>{displayName}</strong>
              <small>Профиль</small>
            </span>
          </Link>
        </aside>

        <main className="main-content">{children}</main>

        <nav className="mobile-nav" aria-label="Мобильная навигация">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`mobile-nav-link ${active ? "active" : ""}`}
              >
                <Icon size={20} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </AuthContext.Provider>
  );
}
