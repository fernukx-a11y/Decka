import { NextResponse } from "next/server";
import { enqueuePlayer } from "@/lib/room-store";
import { createDurakGame, DurakStoreError } from "@/lib/durak-store";
import { getSessionUserId } from "@/lib/session";

export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || body.game !== "durak" || body.mode !== "1v1") {
    return NextResponse.json(
      { error: "Invalid matchmaking request." },
      { status: 400 },
    );
  }

  try {
    const result = await enqueuePlayer({
      game: body.game,
      playerId: userId,
    });
    if (result.status === "matched") {
      await createDurakGame(result.roomId);
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof DurakStoreError) {
      if (error.code === "ROOM_NOT_FOUND") {
        return NextResponse.json(
          { error: "Room not found." },
          { status: 404 },
        );
      }
      if (
        error.code === "ROOM_NOT_READY" ||
        error.code === "INVALID_STATE"
      ) {
        return NextResponse.json(
          { error: "Game state is invalid." },
          { status: 409 },
        );
      }
    }
    console.error("Matchmaking failed.", error);
    return NextResponse.json(
      { error: "Matchmaking is temporarily unavailable." },
      { status: 503 },
    );
  }
}
