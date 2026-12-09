import { NextResponse } from "next/server";
import { joinRoom, RoomJoinError } from "@/lib/room-store";
import { createDurakGame, DurakStoreError } from "@/lib/durak-store";
import { getSessionUserId } from "@/lib/session";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  try {
    const room = await joinRoom(id, userId);
    if (room.game === "durak" && room.status === "ready") {
      await createDurakGame(room.id);
    }
    return NextResponse.json(room);
  } catch (error) {
    if (error instanceof RoomJoinError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    if (error instanceof DurakStoreError) {
      if (error.code === "ROOM_NOT_FOUND") {
        return NextResponse.json({ error: "Room not found." }, { status: 404 });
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

    console.error("Room join failed.", error);
    return NextResponse.json(
      { error: "Could not join this room. Please try again." },
      { status: 503 },
    );
  }
}
