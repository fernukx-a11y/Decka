import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getRoomStore } from "@/lib/room-store";
import { getSessionUserId } from "@/lib/session";

export async function POST(request: Request) {
  const body = await request.json();
  const sessionUserId = await getSessionUserId();
  if (!sessionUserId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (
    body.game !== "durak" ||
    body.mode !== "1v1"
  ) {
    return NextResponse.json(
      { error: "Invalid matchmaking request." },
      { status: 400 },
    );
  }

  const store = getRoomStore();
  const waiting = [...store.queues.values()].find(
    (entry) =>
      entry.game === body.game &&
      entry.mode === body.mode &&
      entry.roomId === null &&
      entry.playerId !== sessionUserId,
  );

  if (!waiting) {
    const id = randomUUID();
    store.queues.set(id, {
      id,
      game: body.game,
      mode: "1v1",
      playerId: sessionUserId,
      roomId: null,
      createdAt: Date.now(),
    });
    return NextResponse.json({ status: "queued", queueId: id });
  }

  const roomId = randomUUID().slice(0, 8).toUpperCase();
  waiting.roomId = roomId;
  store.rooms.set(roomId, {
    id: roomId,
    game: body.game,
    mode: "1v1",
    private: false,
    playerIds: [waiting.playerId, sessionUserId],
    status: "ready",
    createdAt: Date.now(),
  });

  const queueId = randomUUID();
  store.queues.set(queueId, {
    id: queueId,
    game: body.game,
    mode: "1v1",
    playerId: sessionUserId,
    roomId,
    createdAt: Date.now(),
  });

  return NextResponse.json({ status: "matched", roomId, queueId });
}
