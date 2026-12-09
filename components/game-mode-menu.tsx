"use client";

import { useEffect, useState } from "react";
import { Users, Zap, LoaderCircle } from "lucide-react";
import type { GameDefinition } from "@/lib/games";
import { useAppAuth } from "@/components/app-shell";

type MatchmakingResult = {
  status: "queued" | "matched" | "cancelled" | "expired";
  queueId?: string;
  roomId?: string;
  error?: string;
};

async function getApiError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;
  return data?.error || fallback;
}

export function getMatchmakingRoomId(
  result: MatchmakingResult,
): string | null {
  if (result.status === "matched" && result.roomId) return result.roomId;
  if (result.status === "cancelled" && result.roomId) return result.roomId;
  return null;
}

export function GameModeMenu({ game }: { game: GameDefinition }) {
  const { status: authStatus, error: authError } = useAppAuth();
  const isAuthenticated = authStatus === "authenticated";
  const [searching, setSearching] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isAuthenticated || !searching || !queueId) return;

    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/matchmaking/${queueId}`, {
          credentials: "same-origin",
        });
        if (!response.ok) {
          throw new Error(
            await getApiError(response, "Не удалось проверить поиск соперника."),
          );
        }
        const data = (await response.json()) as MatchmakingResult;
        if (data.status === "matched" && data.roomId) {
          setRoomId(data.roomId);
          setSearching(false);
          window.clearInterval(timer);
        } else if (data.status === "cancelled") {
          if (data.roomId) {
            setRoomId(data.roomId);
            setSearching(false);
            window.clearInterval(timer);
            return;
          }
          setSearching(false);
          setError("Поиск соперника отменён.");
          window.clearInterval(timer);
        } else if (data.status === "expired") {
          setSearching(false);
          setError("Время поиска истекло. Начните новый поиск.");
          window.clearInterval(timer);
        }
      } catch (reason) {
        setSearching(false);
        setError(reason instanceof Error ? reason.message : "Ошибка поиска.");
        window.clearInterval(timer);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isAuthenticated, queueId, searching]);

  async function startQuickSearch() {
    if (!isAuthenticated) {
      setError(authError || "Войдите в аккаунт, чтобы начать игру.");
      return;
    }

    setError("");
    setRoomId(null);
    setQueueId(null);
    setSearching(true);

    try {
      const response = await fetch("/api/matchmaking", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          game: game.slug,
          mode: "1v1",
        }),
      });

      const data = (await response.json()) as MatchmakingResult;
      if (!response.ok) {
        throw new Error(data.error || "Поиск соперника недоступен.");
      }

      setQueueId(data.queueId ?? null);
      const existingRoomId = getMatchmakingRoomId(data);
      if (existingRoomId) {
        setRoomId(existingRoomId);
        setSearching(false);
      } else if (data.status === "cancelled") {
        setSearching(false);
        setError("Вы уже находитесь в активной комнате.");
      } else if (data.status !== "queued" || !data.queueId) {
        throw new Error("Сервер не подтвердил постановку в очередь.");
      }
    } catch (reason) {
      setSearching(false);
      setError(reason instanceof Error ? reason.message : "Произошла ошибка.");
    }
  }

  async function cancelSearch() {
    if (queueId && isAuthenticated) {
      try {
        const response = await fetch(`/api/matchmaking/${queueId}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        const data = (await response.json()) as MatchmakingResult;
        if (!response.ok) {
          throw new Error(data.error || "Не удалось отменить поиск.");
        }
        if (data.status === "matched" && data.roomId) {
          setRoomId(data.roomId);
          setSearching(false);
          return;
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Ошибка отмены.");
        return;
      }
    }
    setQueueId(null);
    setSearching(false);
  }

  async function createPrivateRoom() {
    if (!isAuthenticated) {
      setError(authError || "Войдите в аккаунт, чтобы создать комнату.");
      return;
    }

    setError("");
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          game: game.slug,
          mode: "1v1",
          private: true,
        }),
      });
      const data = (await response.json()) as { id?: string; error?: string };
      if (!response.ok) {
        throw new Error(data.error || "Не удалось создать комнату.");
      }
      if (!data.id) {
        throw new Error("Сервер не вернул созданную комнату.");
      }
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
        <button
          className="mode-card"
          type="button"
          onClick={startQuickSearch}
          disabled={!isAuthenticated}
        >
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
            <span
              className="cancel-label"
              onClick={(event) => {
                event.stopPropagation();
                void cancelSearch();
              }}
            >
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
          disabled={!isAuthenticated}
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

      {authStatus === "loading" && (
        <p className="eyebrow">Проверяем авторизацию...</p>
      )}
      {authStatus === "unauthenticated" && (
        <p className="form-error">
          {authError || "Не удалось подтвердить сессию. Откройте D3cka через Telegram."}
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}
