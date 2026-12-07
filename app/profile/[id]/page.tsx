"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useParams } from "next/navigation";

type PublicProfile = {
  id: string;
  firstName: string;
  lastName: string;
  username: string | null;
  photoUrl: string | null;
  privateProfile: boolean;
  allowTelegramLink: boolean;
  matches: Array<{ id: string; game: string; result: "win" | "loss" | "finished"; finishedAt: number }>;
  games: string[];
};

export default function PublicProfilePage() {
  const params = useParams<{ id: string }>();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    fetch(`/api/profile/${params.id}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("not found");
        return response.json();
      })
      .then((data) => setProfile(data.profile))
      .catch(() => setNotFound(true));
  }, [params.id]);

  if (notFound) {
    return (
      <div className="page simple-page">
        <Link className="back-link" href="/"><ArrowLeft size={18} />Назад</Link>
        <section className="empty-state"><h2>Профиль не найден</h2></section>
      </div>
    );
  }

  if (!profile) {
    return <div className="page simple-page"><section className="empty-state"><h2>Загрузка профиля...</h2></section></div>;
  }

  const name = [profile.firstName, profile.lastName].filter(Boolean).join(" ");
  const telegramUrl = profile.allowTelegramLink && profile.username
    ? `https://t.me/${profile.username}`
    : null;

  return (
    <div className="page simple-page">
      <Link className="back-link" href="/"><ArrowLeft size={18} />Назад</Link>
      <header className="page-header">
        <div><p className="eyebrow">Игрок</p><h1>Профиль</h1></div>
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
          {profile.username && !profile.privateProfile && <p>@{profile.username}</p>}
          {telegramUrl && (
            <a className="telegram-link" href={telegramUrl} target="_blank" rel="noreferrer">
              Открыть в Telegram
            </a>
          )}
        </div>
      </section>

      {profile.privateProfile ? (
        <section className="empty-state profile-private">
          <h2>Закрытый профиль</h2>
          <p>Игрок ограничил видимость своей информации.</p>
        </section>
      ) : (
        <section className="profile-section">
          <div className="section-heading"><p className="eyebrow">Активность</p><h2>Игры</h2></div>
          <div className="game-chips">
            {profile.games.map((game) => <span key={game}>{game}</span>)}
            {profile.games.length === 0 && <p className="muted-copy">Сыгранных игр пока нет.</p>}
          </div>
          <div className="match-list">
            {profile.matches.map((match) => (
              <div className="match-row" key={match.id}>
                <div><strong>{match.game}</strong><span>{new Date(match.finishedAt).toLocaleDateString("ru-RU")}</span></div>
                <span className={`match-result ${match.result}`}>
                  {match.result === "win" ? "Победа" : match.result === "loss" ? "Поражение" : "Завершён"}
                </span>
              </div>
            ))}
            {profile.matches.length === 0 && <p className="muted-copy">История матчей недоступна.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
