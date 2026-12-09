"use client";

import { LoaderCircle, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { DurakCard, DurakCardBack } from "@/components/durak-card";
import type { DurakPublicState } from "@/lib/durak-store";
import type { DurakCard as Card, DurakSeat } from "@/lib/durak-types";

type DurakPlayer = {
  id: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  seat: number;
};

type DurakTableProps = {
  roomId: string;
  players: DurakPlayer[];
  viewerId: string;
};

async function getApiError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => null)) as
    | { error?: string }
    | null;
  return data?.error || fallback;
}

export function DurakTable({ roomId, players, viewerId }: DurakTableProps) {
  const [state, setState] = useState<DurakPublicState | null>(null);
  const [viewerSeat, setViewerSeat] = useState<DurakSeat | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);
  const [selectedAttackCardId, setSelectedAttackCardId] = useState("");
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [moveMessage, setMoveMessage] = useState("");

  async function loadState(showLoading = false, force = false) {
    if (submittingRef.current && !force) return;
    if (showLoading) setLoading(true);
    try {
      const response = await fetch(`/api/rooms/${roomId}/game`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(
          await getApiError(response, "Не удалось загрузить игровое состояние."),
        );
      }
      const nextState = (await response.json()) as DurakPublicState;
      setState(nextState);
      const viewer = nextState.players.find(
        (publicPlayer) => publicPlayer.userId === viewerId,
      );
      setViewerSeat(viewer?.seat ?? null);
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Не удалось загрузить игровое состояние.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadState();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadState();
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [players, roomId, viewerId]);

  useEffect(() => {
    setSelectedCardIds([]);
    setSelectedAttackCardId("");
  }, [state?.version, state?.phase]);

  async function submitMove(body: Record<string, unknown>) {
    if (submittingRef.current || !state) return;
    submittingRef.current = true;
    setSubmitting(true);
    setMoveMessage("");

    try {
      const response = await fetch(`/api/rooms/${roomId}/game`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          version: state.version,
        }),
      });

      if (response.status === 409) {
        setMoveMessage("Состояние обновилось. Загружаем актуальную партию...");
        await loadState(false, true);
        return;
      }

      if (response.status === 422) {
        const message = await getApiError(
          response,
          "Этот ход сейчас недопустим.",
        );
        setMoveMessage(message);
        return;
      }

      if (response.status === 401) {
        setMoveMessage("Нужно снова войти в аккаунт.");
        return;
      }

      if (response.status === 403) {
        setMoveMessage("Вы не участвуете в этой партии.");
        return;
      }

      if (!response.ok) {
        throw new Error(
          await getApiError(response, "Не удалось отправить ход."),
        );
      }

      const nextState = (await response.json()) as DurakPublicState;
      setState(nextState);
      setSelectedCardIds([]);
      setSelectedAttackCardId("");
      setError("");
      setMoveMessage("");
    } catch (reason) {
      setMoveMessage(
        reason instanceof Error
          ? reason.message
          : "Не удалось отправить ход.",
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const opponents = useMemo(() => {
    if (!state || viewerSeat === null) return [];
    const opponentSeat: DurakSeat = viewerSeat === 0 ? 1 : 0;
    const publicPlayer = state.players.find(
      (player) => player.seat === opponentSeat,
    );
    return players.filter((player) => player.id === publicPlayer?.userId);
  }, [players, state, viewerSeat]);

  if (loading && !state) {
    return (
      <section className="durak-loading" aria-live="polite">
        <LoaderCircle className="spin" size={28} />
        <span>Подготовка игрового стола...</span>
      </section>
    );
  }

  if (!state || viewerSeat === null) {
    return (
      <section className="durak-loading" aria-live="polite">
        <p>{error || "Не удалось определить место игрока."}</p>
        <button
          type="button"
          className="durak-secondary-button"
          onClick={() => window.location.reload()}
        >
          <RotateCcw size={16} />
          Обновить
        </button>
      </section>
    );
  }

  const opponentSeat: DurakSeat = viewerSeat === 0 ? 1 : 0;
  const ownPlayer = players.find((player) =>
    state.players.some(
      (publicPlayer) =>
        publicPlayer.seat === viewerSeat &&
        publicPlayer.userId === player.id,
    ),
  );
  const opponent = opponents[0];

  const isAttacker = state.attackerSeat === viewerSeat;
  const isDefender = state.defenderSeat === viewerSeat;
  const turnLabel =
    state.status === "finished"
      ? "Партия завершена"
      : state.phase === "defending"
        ? isDefender
          ? "Защищайтесь"
          : "Соперник отбивается"
        : isAttacker
          ? "Ваш ход"
          : "Ход соперника";

  function toggleCard(card: Card) {
    if (!state || submittingRef.current || state.status === "finished") return;

    if (isDefender && state.phase === "defending" && selectedAttackCardId) {
      void submitMove({
        action: "defend",
        attackCardId: selectedAttackCardId,
        defenseCardId: card.id,
      });
      return;
    }

    setSelectedCardIds((current) =>
      current.includes(card.id)
        ? current.filter((cardId) => cardId !== card.id)
        : state.table.length === 0
          ? [...current, card.id]
          : [card.id],
    );
  }

  function attackSelectedCards() {
    if (!state || selectedCardIds.length === 0) return;
    if (state.table.length === 0) {
      void submitMove({
        action: "attack",
        cardIds: selectedCardIds,
      });
      return;
    }
    void submitMove({
      action: "throw",
      cardId: selectedCardIds[0],
    });
  }

  const canFinishThrowing =
    isAttacker &&
    state.phase === "attacking" &&
    state.table.length > 0 &&
    !submitting;
  const canFinishDefense =
    isDefender &&
    state.phase === "defending" &&
    state.table.length > 0 &&
    state.table.every((pair) => pair.defense !== null) &&
    !submitting;
  const canTakeCards =
    isDefender &&
    state.status === "playing" &&
    state.table.length > 0 &&
    !submitting;

  const winner = state.winnerUserId
    ? players.find((player) => player.id === state.winnerUserId)
    : null;

  return (
    <section className="durak-table" aria-label="Игровой стол Дурака">
      <header className="durak-table-header">
        <button
          type="button"
          className="durak-icon-button"
          aria-label="Закрыть и вернуться к режимам"
          onClick={() => window.history.back()}
        >
          ←
        </button>
        <div className={`durak-turn ${isAttacker || isDefender ? "active" : ""}`}>
          <span />
          {turnLabel}
        </div>
        <span className="durak-version">Ход {state.version}</span>
      </header>

      {error && (
        <div className="durak-sync-error" role="status">
          {error}
        </div>
      )}

      {state.status === "finished" && (
        <div className="durak-result-overlay" role="dialog" aria-modal="true">
          <div className="durak-result-card">
            <p className="eyebrow">Партия завершена</p>
            <h2>
              {state.winnerUserId === viewerId
                ? "Вы победили"
                : `${[winner?.firstName, winner?.lastName].filter(Boolean).join(" ") || "Соперник"} победил`}
            </h2>
            <button
              type="button"
              className="primary-action"
              onClick={() => window.history.back()}
            >
              Вернуться
            </button>
          </div>
        </div>
      )}

      <div className="durak-opponent-zone">
        <div className="durak-player">
          {opponent?.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={opponent.photoUrl} alt="" />
          ) : (
            <span>{opponent?.firstName[0] || "С"}</span>
          )}
          <div>
            <strong>
              {[opponent?.firstName, opponent?.lastName].filter(Boolean).join(" ") ||
                "Соперник"}
            </strong>
            <small>{state.opponentCardCount} карт</small>
          </div>
          {state.attackerSeat === opponentSeat && (
            <span className="durak-role">Атакует</span>
          )}
          {state.defenderSeat === opponentSeat && (
            <span className="durak-role">Защищается</span>
          )}
        </div>

        <div className="durak-opponent-cards" aria-label="Карты соперника">
          {Array.from({ length: Math.min(state.opponentCardCount, 12) }, (_, index) => (
            <DurakCardBack key={index} compact />
          ))}
          {state.opponentCardCount > 12 && (
            <span className="durak-card-overflow">+{state.opponentCardCount - 12}</span>
          )}
        </div>
      </div>

      <div className="durak-board">
        <div className="durak-deck-zone">
          {state.deckCardCount > 0 ? (
            <div className="durak-deck" aria-label={`Колода: ${state.deckCardCount} карт`}>
              {state.trumpCard && (
                <div className="durak-trump-card">
                  <DurakCard card={state.trumpCard} compact />
                </div>
              )}
              <span className="durak-deck-count">{state.deckCardCount}</span>
            </div>
          ) : (
            <div className="durak-deck-empty">
              <span>Колода</span>
              <strong>0</strong>
            </div>
          )}
          <span className="durak-deck-label">Козырь и колода</span>
        </div>

        <div className="durak-battlefield">
          {state.table.length === 0 ? (
            <div className="durak-empty-battlefield">
              <span>Стол свободен</span>
            </div>
          ) : (
            state.table.map((pair, index) => (
              <div className="durak-pair" key={`${pair.attack.id}-${index}`}>
                <DurakCard
                  card={pair.attack}
                  compact
                  onClick={
                    isDefender &&
                    state.phase === "defending" &&
                    pair.defense === null &&
                    !submitting
                      ? () => setSelectedAttackCardId(pair.attack.id)
                      : undefined
                  }
                />
                {pair.defense && (
                  <DurakCard card={pair.defense} compact />
                )}
              </div>
            ))
          )}
        </div>

        <div className="durak-discard-zone">
          <div className="durak-discard-stack">
            {state.discardCardCount > 0 && <DurakCardBack compact />}
            <span>{state.discardCardCount}</span>
          </div>
          <span className="durak-deck-label">Отбой</span>
        </div>
      </div>

      <div className="durak-own-zone">
        <div className="durak-player durak-player-own">
          {ownPlayer?.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ownPlayer.photoUrl} alt="" />
          ) : (
            <span>{ownPlayer?.firstName[0] || "Я"}</span>
          )}
          <div>
            <strong>
              {[ownPlayer?.firstName, ownPlayer?.lastName].filter(Boolean).join(" ") ||
                "Игрок"}
            </strong>
            <small>{state.ownCards.length} карт</small>
          </div>
          {state.attackerSeat === viewerSeat && (
            <span className="durak-role">Атакует</span>
          )}
          {state.defenderSeat === viewerSeat && (
            <span className="durak-role">Защищается</span>
          )}
        </div>

        <div className="durak-own-cards" aria-label="Карты игрока">
          {state.ownCards.map((card) => (
            <DurakCard
              key={card.id}
              card={card}
              selected={
                selectedCardIds.includes(card.id) ||
                (isDefender &&
                  state.phase === "defending" &&
                  selectedCardIds.length === 1 &&
                  selectedCardIds[0] === card.id)
              }
              onClick={
                state.status === "playing" && !submitting
                  ? () => toggleCard(card)
                  : undefined
              }
            />
          ))}
        </div>
      </div>

      <div className="durak-actions" aria-label="Игровые действия">
        {moveMessage && (
          <span className="durak-move-message" role="status">
            {moveMessage}
          </span>
        )}
        {(isAttacker || isDefender) && state.status === "playing" && (
          <>
            {isAttacker &&
              state.phase === "attacking" &&
              selectedCardIds.length > 0 && (
                <button
                  type="button"
                  className="durak-primary-button"
                  disabled={submitting}
                  onClick={attackSelectedCards}
                >
                  {submitting ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : state.table.length === 0
                    ? "Атаковать"
                    : "Подкинуть"}
                </button>
              )}
            {canFinishThrowing && (
              <button
                type="button"
                className="durak-secondary-button"
                disabled={submitting}
                onClick={() => void submitMove({ action: "finish_throwing" })}
              >
                Завершить подкидывание
              </button>
            )}
            {canTakeCards && (
              <button
                type="button"
                className="durak-danger-button"
                disabled={submitting}
                onClick={() => void submitMove({ action: "take" })}
              >
                Беру
              </button>
            )}
            {canFinishDefense && (
              <button
                type="button"
                className="durak-primary-button"
                disabled={submitting}
                onClick={() => void submitMove({ action: "finish_defense" })}
              >
                Бито
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
