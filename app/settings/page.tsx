"use client";

import { useEffect, useState } from "react";

type Privacy = {
  privateProfile: boolean;
  allowTelegramLink: boolean;
  showMatchHistory: boolean;
};

export default function SettingsPage() {
  const [privacy, setPrivacy] = useState<Privacy>({
    privateProfile: false,
    allowTelegramLink: true,
    showMatchHistory: true,
  });

  useEffect(() => {
    fetch("/api/auth/me")
      .then((response) => response.json())
      .then(async (data) => {
        if (!data.user) return;
        const profile = await fetch(`/api/profile/${data.user.id}`).then((response) =>
          response.json(),
        );
        setPrivacy({
          privateProfile: Boolean(profile.profile?.privateProfile),
          allowTelegramLink: Boolean(profile.profile?.allowTelegramLink),
          showMatchHistory: Boolean(profile.profile?.showMatchHistory),
        });
      });
  }, []);

  async function save(next: Privacy) {
    setPrivacy(next);
    await fetch("/api/settings/privacy", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
  }

  const privacyItems: Array<{ key: keyof Privacy; title: string; description: string }> =
    [
      { key: "privateProfile", title: "Закрытый профиль", description: "Скрыть данные от других игроков" },
      { key: "allowTelegramLink", title: "Переход в Telegram", description: "Разрешить открывать профиль в Telegram" },
      { key: "showMatchHistory", title: "История матчей", description: "Показывать результаты другим игрокам" },
    ];

  return (
    <div className="page simple-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Система</p>
          <h1>Настройки</h1>
        </div>
      </header>
      <section className="privacy-section">
        <p className="eyebrow">Приватность</p>
        {privacyItems.map((item) => (
          <button
            type="button"
            className="privacy-row"
            key={item.key}
            onClick={() => save({ ...privacy, [item.key]: !privacy[item.key] })}
          >
            <span>
              <strong>{item.title}</strong>
              <small>{item.description}</small>
            </span>
            <span className={`toggle ${privacy[item.key] ? "on" : ""}`}>
              <i />
            </span>
          </button>
        ))}
      </section>
    </div>
  );
}
