import { ArrowLeft, Copy, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getRoomStore } from "@/lib/room-store";
import { getUserById } from "@/lib/user-store";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const room = getRoomStore().rooms.get(id);
  if (!room) notFound();
  const firstPlayer = getUserById(room.playerIds[0]);
  const secondPlayer = room.playerIds[1] ? getUserById(room.playerIds[1]) : null;
  const firstName = firstPlayer
    ? [firstPlayer.firstName, firstPlayer.lastName].filter(Boolean).join(" ")
    : "Игрок";
  const secondName = secondPlayer
    ? [secondPlayer.firstName, secondPlayer.lastName].filter(Boolean).join(" ")
    : "Свободное место";

  return (
    <div className="page room-page">
      <Link href="/games/durak" className="back-link">
        <ArrowLeft size={18} />
        Режимы
      </Link>

      <section className="room-panel">
        <div className="room-status">
          <span className={room.status === "ready" ? "ready-dot" : ""} />
          {room.status === "ready" ? "Игроки найдены" : "Ожидание игрока"}
        </div>

        <div className="room-heading">
          <p className="eyebrow">Комната Дурака</p>
          <h1>{room.status === "ready" ? "Комната готова" : "Пригласите друга"}</h1>
        </div>

        <div className="room-code">
          <span>Код комнаты</span>
          <strong>{room.id}</strong>
          <button type="button" aria-label="Скопировать код" title="Скопировать код">
            <Copy size={18} />
          </button>
        </div>

        <div className="players-grid">
          <div className="player-slot">
            {firstPlayer?.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="slot-avatar" src={firstPlayer.photoUrl} alt="" />
            ) : (
              <div className="slot-avatar">{firstName[0] || "Я"}</div>
            )}
            <Link href={`/profile/${firstPlayer?.id || ""}`}><strong>{firstName}</strong></Link>
            <span>Готов</span>
          </div>
          <div className={room.status === "ready" ? "player-slot" : "player-slot empty"}>
            {secondPlayer?.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="slot-avatar" src={secondPlayer.photoUrl} alt="" />
            ) : (
              <div className="slot-avatar">
                {room.status === "ready" ? <Users size={22} /> : "?"}
              </div>
            )}
            {secondPlayer ? (
              <Link href={`/profile/${secondPlayer.id}`}><strong>{secondName}</strong></Link>
            ) : (
              <strong>{secondName}</strong>
            )}
            <span>{room.status === "ready" ? "Готов" : "Ожидается"}</span>
          </div>
        </div>

        <div className="room-notice">
          <ShieldCheck size={18} />
          <span>Игровая механика будет подключена после создания игрового движка.</span>
        </div>
      </section>
    </div>
  );
}
