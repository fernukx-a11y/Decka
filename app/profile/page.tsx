"use client";

import { useEffect, useState } from "react";

type MatchRecord = {
  id: string;
  game: string;
  result: "win" | "loss" | "finished";
  finishedAt: number;
};

type Profile = {
  id: string;
  firstName: string;
  lastName: string;
  username: string | null;
  photoUrl: string | null;
  matches: MatchRecord[];
  games: string[];
  privateProfile: boolean;
  allowTelegramLink: boolean;
};

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);

  useEffect(() => {
    async function load() {
      const me = await fetch("/api/auth/me").then((response) => response.json());
      if (!me.user) return;
      const result = await fetch(`/api/profile/${me.user.id}`).then((response) =>
        response.json(),
      );
      setProfile(result.profile);
    }
    load();
  }, []);

  if (!profile) {
    return (
      <div className="page simple-page">
        <section className="empty-state">
          <h2>Загрузка профиля...</h2>
        </section>
      </div>
    );
  }

  const name = [profile.firstName, profile.lastName].filter(Boolean).join(" ");
  const telegramUrl = profile.username
    ? `https://t.me/${profile.username}`
    : null;

  return (
    <div className="page simple-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Аккаунт</p>
          <h1>Профиль</h1>
        </div>
      </header>

      <section className="profile-card profile-card-large">
        {profile.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="profile-avatar" src={profile.photoUrl} alt="" />
        ) : (
          <div className="profile-avatar">{name[0] || "И"}</div>
        )}
        <div className="profile-copy">
          <h2>{name}</h2>
          {profile.username && <p>@{profile.username}</p>}
          {profile.allowTelegramLink && telegramUrl && (
            <a className="telegram-link" href={telegramUrl} target="_blank" rel="noreferrer">
              Открыть в Telegram
            </a>
          )}
        </div>
      </section>

      <section className="profile-section">
        <div className="section-heading">
          <p className="eyebrow">Активность</p>
          <h2>Игры и матчи</h2>
        </div>
        {profile.games.length > 0 ? (
          <div className="game-chips">
            {profile.games.map((game) => (
              <span key={game}>{game}</span>
            ))}
          </div>
        ) : (
          <p className="muted-copy">Игры ещё не начаты.</p>
        )}

        <div className="match-list">
          {profile.matches.map((match) => (
            <div className="match-row" key={match.id}>
              <div>
                <strong>{match.game}</strong>
                <span>{new Date(match.finishedAt).toLocaleDateString("ru-RU")}</span>
              </div>
              <span className={`match-result ${match.result}`}>
                {match.result === "win" ? "Победа" : match.result === "loss" ? "Поражение" : "Завершён"}
              </span>
            </div>
          ))}
          {profile.matches.length === 0 && (
            <p className="muted-copy">История матчей пока пустая.</p>
          )}
        </div>
      </section>
    </div>
  );
}
