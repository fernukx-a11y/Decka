"use client";

import { useEffect, useRef, useState } from "react";
import { Users, Zap, LoaderCircle } from "lucide-react";
import type { GameDefinition } from "@/lib/games";
import {
  createRequestSequence,
  createSequentialPoll,
} from "@/lib/client-request-control";
import { useAppAuth } from "@/components/app-shell";
import type { DurakReadinessPublicState } from "@/components/durak-readiness";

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

export function hasConfirmedReadinessParticipants(
  state: DurakReadinessPublicState,
  roomId: string,
): boolean {
  const distinctUsers = new Set(state.players.map((player) => player.userId));
  const distinctSeats = new Set(state.players.map((player) => player.seat));
  const activeState =
    state.status === "started" ||
    (state.status === "waiting" && state.remainingSeconds > 0);

  return (
    state.roomId === roomId &&
    activeState &&
    state.players.length === 2 &&
    distinctUsers.size === 2 &&
    distinctSeats.size === 2 &&
    state.players.every((player) => player.seat === 0 || player.seat === 1)
  );
}

async function verifyMatchmakingRoom(roomId: string) {
  const response = await fetch(`/api/rooms/${roomId}/readiness`, {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "x-matchmaking-room-verification": "1" },
  });
  if (!response.ok) {
    throw new Error(
      await getApiError(response, "Не удалось подтвердить участников комнаты."),
    );
  }

  const state = (await response.json()) as DurakReadinessPublicState;
  if (!hasConfirmedReadinessParticipants(state, roomId)) {
    throw new Error("Сервер не подтвердил наличие двух участников.");
  }
}

export function GameModeMenu({ game }: { game: GameDefinition }) {
  const { status: authStatus, error: authError } = useAppAuth();
  const isAuthenticated = authStatus === "authenticated";
  const [searching, setSearching] = useState(false);
  const [queueId, setQueueId] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [creatingPrivateRoom, setCreatingPrivateRoom] = useState(false);
  const [cancelingSearch, setCancelingSearch] = useState(false);
  const searchGeneration = useRef(createRequestSequence());
  const searchActive = useRef(false);
  const privateRoomPending = useRef(false);
  const cancelingSearchRef = useRef(false);

  useEffect(() => {
    if (!isAuthenticated || !searching || !queueId) return;

    let disposed = false;
    const generation = searchGeneration.current.current();
    const poll = async () => {
      if (disposed || !searchGeneration.current.isCurrent(generation)) return;
      try {
        const response = await fetch(`/api/matchmaking/${queueId}`, {
          credentials: "same-origin",
        });
        if (disposed || !searchGeneration.current.isCurrent(generation)) return;
        if (!response.ok) {
          throw new Error(
            await getApiError(response, "Не удалось проверить поиск соперника."),
          );
        }
        const data = (await response.json()) as MatchmakingResult;
        if (data.status === "matched" && data.roomId) {
          await verifyMatchmakingRoom(data.roomId);
          if (disposed || !searchGeneration.current.isCurrent(generation)) return;
          setRoomId(data.roomId);
          searchActive.current = false;
          setSearching(false);
        } else if (data.status === "cancelled") {
          if (data.roomId) {
            await verifyMatchmakingRoom(data.roomId);
            if (disposed || !searchGeneration.current.isCurrent(generation)) return;
            setRoomId(data.roomId);
            searchActive.current = false;
            setSearching(false);
            return;
          }
          searchActive.current = false;
          setSearching(false);
          setError("Поиск соперника отменён.");
        } else if (data.status === "expired") {
          searchActive.current = false;
          setSearching(false);
          setError("Время поиска истекло. Начните новый поиск.");
        }
      } catch (reason) {
        if (disposed || !searchGeneration.current.isCurrent(generation)) return;
        searchActive.current = false;
        setSearching(false);
        setError(reason instanceof Error ? reason.message : "Ошибка поиска.");
      }
    };
    const poller = createSequentialPoll(
      poll,
      1000,
      (callback, delay) => window.setTimeout(callback, delay),
      (timer) => window.clearTimeout(timer),
    );
    poller.start(1000);

    return () => {
      disposed = true;
      poller.stop();
    };
  }, [isAuthenticated, queueId, searching]);

  async function startQuickSearch() {
    if (
      searchActive.current ||
      privateRoomPending.current ||
      cancelingSearchRef.current
    ) return;
    if (!isAuthenticated) {
      setError(authError || "Войдите в аккаунт, чтобы начать игру.");
      return;
    }

    searchActive.current = true;
    const generation = searchGeneration.current.next();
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
      if (!searchGeneration.current.isCurrent(generation)) return;
      if (!response.ok) {
        throw new Error(data.error || "Поиск соперника недоступен.");
      }

      setQueueId(data.queueId ?? null);
      const existingRoomId = getMatchmakingRoomId(data);
      if (existingRoomId) {
        await verifyMatchmakingRoom(existingRoomId);
        if (!searchGeneration.current.isCurrent(generation)) return;
        setRoomId(existingRoomId);
        searchActive.current = false;
        setSearching(false);
      } else if (data.status === "cancelled") {
        searchActive.current = false;
        setSearching(false);
        setError("Поиск отменён. Попробуйте начать новый поиск.");
      } else if (data.status !== "queued" || !data.queueId) {
        throw new Error("Сервер не подтвердил постановку в очередь.");
      }
    } catch (reason) {
      if (!searchGeneration.current.isCurrent(generation)) return;
      searchActive.current = false;
      setSearching(false);
      setError(reason instanceof Error ? reason.message : "Произошла ошибка.");
    }
  }

  async function cancelSearch() {
    if (!searchActive.current || cancelingSearch) return;
    const generation = searchGeneration.current.next();
    searchActive.current = false;
    cancelingSearchRef.current = true;
    setCancelingSearch(true);
    setSearching(false);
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
          await verifyMatchmakingRoom(data.roomId);
          if (!searchGeneration.current.isCurrent(generation)) return;
          setRoomId(data.roomId);
          return;
        }
      } catch (reason) {
        if (!searchGeneration.current.isCurrent(generation)) return;
        searchActive.current = true;
        setSearching(true);
        setError(reason instanceof Error ? reason.message : "Ошибка отмены.");
        return;
      } finally {
        cancelingSearchRef.current = false;
        setCancelingSearch(false);
      }
    }
    setQueueId(null);
    cancelingSearchRef.current = false;
    setCancelingSearch(false);
  }

  async function createPrivateRoom() {
    if (
      searchActive.current ||
      privateRoomPending.current ||
      cancelingSearchRef.current
    ) return;
    if (!isAuthenticated) {
      setError(authError || "Войдите в аккаунт, чтобы создать комнату.");
      return;
    }

    privateRoomPending.current = true;
    setCreatingPrivateRoom(true);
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
    } finally {
      privateRoomPending.current = false;
      setCreatingPrivateRoom(false);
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
          disabled={
            !isAuthenticated ||
            searching ||
            creatingPrivateRoom ||
            cancelingSearch
          }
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
            queueId ? (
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
              <span className="cancel-label">Подключаемся...</span>
            )
          ) : (
            <span className="mode-arrow">→</span>
          )}
        </button>

        <button
          className="mode-card"
          type="button"
          onClick={createPrivateRoom}
          disabled={
            !isAuthenticated ||
            searching ||
            creatingPrivateRoom ||
            cancelingSearch
          }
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
