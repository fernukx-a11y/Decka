import { NextResponse } from "next/server";
import { enqueuePlayer } from "@/lib/room-store";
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
    return NextResponse.json(result);
  } catch (error) {
    console.error("Matchmaking failed.", error);
    return NextResponse.json(
      { error: "Matchmaking is temporarily unavailable." },
      { status: 503 },
    );
  }
}
