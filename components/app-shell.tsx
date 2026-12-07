"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gamepad2, History, Home, Settings, Users } from "lucide-react";
import { useEffect, useState } from "react";
const navItems = [
  { href: "/", label: "Главная", icon: Home },
  { href: "/friends", label: "Друзья", icon: Users },
  { href: "/history", label: "История", icon: History },
  { href: "/profile", label: "Профиль", icon: Gamepad2 },
  { href: "/settings", label: "Настройки", icon: Settings },
];

type TelegramUser = {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
};

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        ready: () => void;
        expand: () => void;
        setHeaderColor: (color: string) => void;
        setBackgroundColor: (color: string) => void;
        initDataUnsafe?: { user?: TelegramUser };
      };
    };
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);

  useEffect(() => {
    async function authenticate() {
      const webApp = window.Telegram?.WebApp;
      if (webApp) {
        webApp.ready();
        webApp.expand();
        webApp.setHeaderColor("#09090b");
        webApp.setBackgroundColor("#09090b");

        const { default: WebApp } = await import("@twa-dev/sdk");
        const initData = WebApp.initData;
        if (initData) {
          const result = await fetch("/api/auth/telegram", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ initData }),
          });
          if (result.ok) {
            const data = await result.json();
            setTelegramUser({
              id: data.user.id,
              first_name: data.user.firstName,
              last_name: data.user.lastName,
              username: data.user.username,
              photo_url: data.user.photoUrl,
            });
            return;
          }
        }
      }

      if (process.env.NODE_ENV !== "production") {
        const result = await fetch("/api/auth/dev", { method: "POST" });
        if (result.ok) {
          const data = await result.json();
          setTelegramUser({
            first_name: data.user.firstName,
            last_name: data.user.lastName,
            username: data.user.username,
            photo_url: data.user.photoUrl,
          });
        }
      }
    }
    authenticate();
  }, []);

  const displayName =
    [telegramUser?.first_name, telegramUser?.last_name].filter(Boolean).join(" ") ||
    "Игрок";

  return (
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
  );
}
