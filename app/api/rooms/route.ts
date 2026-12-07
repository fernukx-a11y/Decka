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

  if (body.game !== "durak" || body.mode !== "1v1") {
    return NextResponse.json(
      { error: "This game mode is not supported yet." },
      { status: 400 },
    );
  }

  const id = randomUUID().slice(0, 8).toUpperCase();
  const room = {
    id,
    game: body.game,
    mode: "1v1" as const,
    private: body.private === true,
    playerIds: [sessionUserId],
    status: "waiting" as const,
    createdAt: Date.now(),
  };

  getRoomStore().rooms.set(id, room);
  return NextResponse.json(room, { status: 201 });
}
