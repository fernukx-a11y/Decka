import type { DurakCard as Card } from "@/lib/durak-types";

type DurakCardProps = {
  card: Card;
  selected?: boolean;
  compact?: boolean;
  onClick?: () => void;
};

const rankLabels: Record<Card["rank"], string> = {
  6: "6",
  7: "7",
  8: "8",
  9: "9",
  10: "10",
  11: "J",
  12: "Q",
  13: "K",
  14: "A",
};

const suitLabels: Record<Card["suit"], string> = {
  spades: "♠",
  clubs: "♣",
  diamonds: "♦",
  hearts: "♥",
};

export function DurakCard({
  card,
  selected = false,
  compact = false,
  onClick,
}: DurakCardProps) {
  const red = card.suit === "hearts" || card.suit === "diamonds";

  return (
    <button
      type="button"
      className={[
        "durak-card",
        red ? "durak-card-red" : "durak-card-black",
        compact ? "durak-card-compact" : "",
        selected ? "selected" : "",
      ].filter(Boolean).join(" ")}
      onClick={onClick}
      disabled={!onClick}
      aria-label={`${rankLabels[card.rank]} ${suitLabels[card.suit]}`}
    >
      <span className="durak-card-corner">
        <strong>{rankLabels[card.rank]}</strong>
        <span>{suitLabels[card.suit]}</span>
      </span>
      <span className="durak-card-suit">{suitLabels[card.suit]}</span>
    </button>
  );
}

export function DurakCardBack({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`durak-card durak-card-back${compact ? " durak-card-compact" : ""}`}
      aria-hidden="true"
    >
      <span className="durak-card-back-mark">D3</span>
    </div>
  );
}
