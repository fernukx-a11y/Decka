"use client";

import { useEffect, useState } from "react";
import { Users, Zap, Link as LinkIcon, LoaderCircle } from "lucide-react";
import type { GameDefinition } from "@/lib/games";

type MatchmakingResult = {
  status: "queued" | "matched";
  queueId?: string;
  roomId?: string;
};

function getPlayerId() {
  const key = "d3cka-player-id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

export function GameModeMenu({ game }: { game: GameDefinition }) {
  const [searching, setSearching] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!searching || !queueId) return;

    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/matchmaking/${queueId}`);
        const data = (await response.json()) as MatchmakingResult;
        if (data.status === "matched" && data.roomId) {
          setRoomId(data.roomId);
          setSearching(false);
          window.clearInterval(timer);
        }
      } catch {
        setError("Не удалось проверить поиск соперника.");
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [queueId, searching]);

  async function startQuickSearch() {
    setError("");
    setRoomId(null);
    setSearching(true);

    try {
      const response = await fetch("/api/matchmaking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          game: game.slug,
          mode: "1v1",
          playerId: getPlayerId(),
        }),
      });

      const data = (await response.json()) as MatchmakingResult;
      if (!response.ok) throw new Error("Поиск соперника недоступен.");

      setQueueId(data.queueId ?? null);
      if (data.status === "matched" && data.roomId) {
        setRoomId(data.roomId);
        setSearching(false);
      }
    } catch (reason) {
      setSearching(false);
      setError(reason instanceof Error ? reason.message : "Произошла ошибка.");
    }
  }

  async function cancelSearch() {
    if (queueId) {
      await fetch(`/api/matchmaking/${queueId}`, { method: "DELETE" });
    }
    setQueueId(null);
    setSearching(false);
  }

  async function createPrivateRoom() {
    setError("");
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          game: game.slug,
          mode: "1v1",
          playerId: getPlayerId(),
          private: true,
        }),
      });
      const data = (await response.json()) as { id?: string };
      if (!response.ok || !data.id) throw new Error("Не удалось создать комнату.");
      window.location.href = `/rooms/${data.id}`;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Произошла ошибка.");
    }
  }

  if (roomId) {
    return (
      <section className="matched-panel">
        <div className="matched-icon">
          <Users size={28} />
        </div>
        <p className="eyebrow">Комната готова</p>
        <h1>Соперник найден</h1>
        <p className="matched-code">{roomId}</p>
        <a className="primary-action" href={`/rooms/${roomId}`}>
          Войти в комнату
        </a>
      </section>
    );
  }

  return (
    <section className="mode-content">
      <div className="mode-heading">
        <div className="game-symbol">{game.shortTitle}</div>
        <div>
          <p className="eyebrow">Режимы игры</p>
          <h1>{game.title}</h1>
        </div>
      </div>

      <div className="mode-grid">
        <button className="mode-card" type="button" onClick={startQuickSearch}>
          <span className="mode-icon">
            {searching ? (
              <LoaderCircle className="spin" size={24} />
            ) : (
              <Zap size={24} />
            )}
          </span>
          <span className="mode-copy">
            <strong>{searching ? "Поиск соперника" : "Быстрая игра"}</strong>
            <small>
              {searching
                ? "Ожидаем подходящего игрока"
                : "Автоматический поиск свободной комнаты"}
            </small>
          </span>
          {searching ? (
            <span className="cancel-label" onClick={cancelSearch}>
              Отменить
            </span>
          ) : (
            <span className="mode-arrow">→</span>
          )}
        </button>

        <button
          className="mode-card"
          type="button"
          onClick={createPrivateRoom}
        >
          <span className="mode-icon">
            <Users size={24} />
          </span>
          <span className="mode-copy">
            <strong>Один на один</strong>
            <small>Создать комнату и пригласить друга</small>
          </span>
          <span className="mode-arrow">→</span>
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}
    </section>
  );
}
