import { ArrowLeft, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getRoomById, getRoomPlayers } from "@/lib/room-store";
import { getSessionUserId } from "@/lib/session";
import { CopyRoomLinkButton, JoinRoomButton } from "@/components/room-actions";
import { DurakReadiness } from "@/components/durak-readiness";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [room, viewerId] = await Promise.all([
    getRoomById(id),
    getSessionUserId(),
  ]);
  if (!room) notFound();
  const players = await getRoomPlayers(room.id);
  const firstPlayer = players[0];
  const secondPlayer = players[1];
  const isPlayer = viewerId ? room.playerIds.includes(viewerId) : false;

  if (
    room.game === "durak" &&
    room.status === "ready" &&
    isPlayer &&
    viewerId
  ) {
    return (
      <div className="page durak-readiness-page">
        <DurakReadiness
          roomId={room.id}
          viewerId={viewerId}
          players={players.map((player) => ({
            id: player.id,
            firstName: player.firstName,
            lastName: player.lastName,
            photoUrl: player.photoUrl,
            seat: player.seat,
          }))}
        />
      </div>
    );
  }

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
          <CopyRoomLinkButton />
        </div>

        <div className="players-grid">
          <div className="player-slot">
            {firstPlayer?.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="slot-avatar" src={firstPlayer.photoUrl} alt="" />
            ) : (
              <div className="slot-avatar">{firstPlayer?.firstName[0] || "И"}</div>
            )}
            {firstPlayer && (
              <Link href={`/profile/${firstPlayer.id}`}>
                <strong>
                  {[firstPlayer.firstName, firstPlayer.lastName].filter(Boolean).join(" ")}
                </strong>
              </Link>
            )}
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
              <Link href={`/profile/${secondPlayer.id}`}>
                <strong>
                  {[secondPlayer.firstName, secondPlayer.lastName].filter(Boolean).join(" ")}
                </strong>
              </Link>
            ) : (
              <>
                <strong>Свободное место</strong>
                {!isPlayer && <JoinRoomButton roomId={room.id} />}
              </>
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
