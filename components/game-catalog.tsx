import Link from "next/link";
import { ArrowUpRight, Gamepad2 } from "lucide-react";
import { games } from "@/lib/games";

export function GameCatalog() {
  return (
    <div className="page catalog-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Игровая платформа</p>
          <h1>Выбери игру</h1>
        </div>
        <div className="online-badge" aria-label="Статус платформы">
          <span />
          Платформа онлайн
        </div>
      </header>

      <section className="game-grid" aria-label="Каталог игр">
        {games.map((game, index) => (
          <Link
            key={game.slug}
            href={game.status === "available" ? `/games/${game.slug}` : "/#soon"}
            className={`game-card game-card-${game.accent}`}
            aria-label={
              game.status === "available"
                ? `Открыть ${game.title}`
                : `${game.title} — скоро`
            }
          >
            <div className="card-noise" />
            <div className="game-card-top">
              <span className="game-index">0{index + 1}</span>
              {game.status === "soon" ? (
                <span className="status-tag">Скоро</span>
              ) : (
                <span className="status-tag live">Доступно</span>
              )}
            </div>

            <div className="game-emblem" aria-hidden="true">
              <span>{game.shortTitle}</span>
            </div>

            <div className="game-card-bottom">
              <div>
                <h2>{game.title}</h2>
                <p>{game.description}</p>
              </div>
              <span className="game-open">
                {game.status === "available" ? (
                  <ArrowUpRight size={22} />
                ) : (
                  <Gamepad2 size={20} />
                )}
              </span>
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
