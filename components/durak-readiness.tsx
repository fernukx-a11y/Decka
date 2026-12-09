"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DurakTable } from "@/components/durak-table";
import {
  createRequestSequence,
  createSequentialPoll,
} from "@/lib/client-request-control";

type ReadinessPlayer = {
  userId: string;
  seat: 0 | 1;
  ready: boolean;
  lastSeenAt: string;
};

export type DurakReadinessPublicState = {
  roomId: string;
  status: "waiting" | "started" | "expired" | "cancelled";
  expiresAt: string | null;
  remainingSeconds: number;
  started: boolean;
  outcome: "waiting" | "started" | "left" | "searching" | "matched";
  newRoomId: string | null;
  players: ReadinessPlayer[];
};

type ReadyPlayer = {
  id: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  seat: number;
};

export function DurakReadiness({
  roomId,
  viewerId,
  players,
}: {
  roomId: string;
  viewerId: string;
  players: ReadyPlayer[];
}) {
  const [state, setState] = useState<DurakReadinessPublicState | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const latestRequest = useRef(createRequestSequence());

  async function loadState(isCurrent: () => boolean) {
    try {
      const response = await fetch(`/api/rooms/${roomId}/readiness`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(data?.error || "Не удалось загрузить готовность.");
      }
      const nextState =
        (await response.json()) as DurakReadinessPublicState;
      if (!isCurrent()) return;
      setState(nextState);
      setError("");
      if (
        nextState.outcome === "matched" &&
        nextState.newRoomId &&
        nextState.newRoomId !== roomId
      ) {
        window.location.href = `/rooms/${nextState.newRoomId}`;
      }
    } catch (reason) {
      if (!isCurrent()) return;
      setError(
        reason instanceof Error
          ? reason.message
          : "Не удалось загрузить готовность.",
      );
    }
  }

  useEffect(() => {
    let disposed = false;
    const poll = async () => {
      if (disposed) return;
      const requestId = latestRequest.current.next();
      await loadState(
        () => !disposed && latestRequest.current.isCurrent(requestId),
      );
    };
    const poller = createSequentialPoll(
      poll,
      1000,
      (callback, delay) => window.setTimeout(callback, delay),
      (timer) => window.clearTimeout(timer),
    );
    poller.start();
    return () => {
      disposed = true;
      poller.stop();
    };
  }, [roomId]);

  useEffect(() => {
    if (state?.outcome !== "left") return;
    const timer = window.setTimeout(() => window.location.replace("/"), 1200);
    return () => window.clearTimeout(timer);
  }, [state?.outcome]);

  async function confirmReady() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const requestId = latestRequest.current.next();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`/api/rooms/${roomId}/readiness`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ready" }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(data?.error || "Не удалось подтвердить готовность.");
      }
      const nextState =
        (await response.json()) as DurakReadinessPublicState;
      if (!latestRequest.current.isCurrent(requestId)) return;
      setState(nextState);
      if (
        nextState.outcome === "matched" &&
        nextState.newRoomId &&
        nextState.newRoomId !== roomId
      ) {
        window.location.href = `/rooms/${nextState.newRoomId}`;
      }
    } catch (reason) {
      if (latestRequest.current.isCurrent(requestId)) {
        setError(
          reason instanceof Error
            ? reason.message
            : "Не удалось подтвердить готовность.",
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (state?.started) {
    return (
      <DurakTable
        roomId={roomId}
        viewerId={viewerId}
        players={players.map((player) => ({
          id: player.id,
          firstName: player.firstName,
          lastName: player.lastName,
          photoUrl: player.photoUrl,
          seat: player.seat,
        }))}
      />
    );
  }

  if (state?.outcome === "left") {
    return (
      <section className="durak-readiness durak-readiness-ended">
        <p className="eyebrow">Время готовности истекло</p>
        <h1>Возвращение в главное меню</h1>
        <button
          type="button"
          className="primary-action"
          onClick={() => window.location.assign("/")}
        >
          В главное меню
        </button>
      </section>
    );
  }

  if (state?.outcome === "searching") {
    return (
      <section className="durak-readiness durak-readiness-searching">
        <LoaderCircle className="spin" size={28} />
        <p className="eyebrow">Поиск продолжается</p>
        <h1>Ищем нового соперника</h1>
      </section>
    );
  }

  const viewerReady =
    state?.players.find((player) => player.userId === viewerId)?.ready ?? false;

  const publicPlayers = state?.players ?? [];

  return (
    <section className="durak-readiness" aria-label="Подтверждение готовности">
      <header className="durak-readiness-header">
        <div>
          <p className="eyebrow">Комната {roomId}</p>
          <h1>Подтвердите готовность</h1>
        </div>
        <div className="durak-readiness-timer" aria-live="polite">
          {String(state?.remainingSeconds ?? 30).padStart(2, "0")}
          <small>сек</small>
        </div>
      </header>

      {error && (
        <div className="durak-sync-error durak-readiness-error" role="status">
          {error}
        </div>
      )}

      <div className="durak-readiness-grid">
        {publicPlayers.map((publicPlayer) => {
          const player = players.find(
            (item) => item.id === publicPlayer.userId,
          );
          const isViewer = publicPlayer.userId === viewerId;
          return (
            <article
              className={`durak-readiness-player ${publicPlayer.ready ? "ready" : ""}`}
              key={publicPlayer.userId}
            >
              {player?.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={player.photoUrl} alt="" />
              ) : (
                <span className="durak-readiness-avatar">
                  {player?.firstName[0] || "И"}
                </span>
              )}
              <div>
                <strong>
                  {[player?.firstName, player?.lastName]
                    .filter(Boolean)
                    .join(" ") || "Игрок"}
                </strong>
                <small>{publicPlayer.ready ? "Готов" : "Ожидает"}</small>
              </div>
              {isViewer && publicPlayer.ready && (
                <span className="durak-ready-label">Вы готовы</span>
              )}
            </article>
          );
        })}
      </div>

      <button
        type="button"
        className="durak-readiness-button"
        disabled={viewerReady || submitting || state?.started}
        onClick={() => void confirmReady()}
      >
        {submitting ? (
          <LoaderCircle className="spin" size={18} />
        ) : viewerReady ? (
          "Вы готовы"
        ) : (
          "Готов"
        )}
      </button>
    </section>
  );
}
