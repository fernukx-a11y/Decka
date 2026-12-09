import { NextResponse } from "next/server";
import { createRoom, RoomJoinError } from "@/lib/room-store";
import { getSessionUserId } from "@/lib/session";

export async function POST(request: Request) {
  const sessionUserId = await getSessionUserId();
  if (!sessionUserId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (body.game !== "durak" || body.mode !== "1v1") {
    return NextResponse.json(
      { error: "This game mode is not supported yet." },
      { status: 400 },
    );
  }

  try {
    const room = await createRoom({
      game: body.game,
      private: body.private === true,
      playerId: sessionUserId,
    });
    return NextResponse.json(room, { status: 201 });
  } catch (error) {
    if (error instanceof RoomJoinError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    console.error("Room creation failed.", error);
    return NextResponse.json(
      { error: "Room creation failed. Please try again." },
      { status: 503 },
    );
  }
}
