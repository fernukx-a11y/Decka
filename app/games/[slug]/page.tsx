import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { games } from "@/lib/games";
import { GameModeMenu } from "@/components/game-mode-menu";

export function generateStaticParams() {
  return games.map((game) => ({ slug: game.slug }));
}

export default async function GamePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const game = games.find((item) => item.slug === slug);

  if (!game) notFound();

  if (game.status === "soon") {
    return (
      <div className="page mode-page">
        <Link href="/" className="back-link">
          <ArrowLeft size={18} />
          Каталог
        </Link>
        <div className="soon-panel">
          <span className="soon-emblem">{game.shortTitle}</span>
          <p className="eyebrow">Скоро</p>
          <h1>{game.title}</h1>
          <p>Эта игра появится в платформе после запуска её игрового движка.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page mode-page">
      <Link href="/" className="back-link">
        <ArrowLeft size={18} />
        Каталог
      </Link>
      <GameModeMenu game={game} />
    </div>
  );
}
