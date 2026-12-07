import { NextResponse } from "next/server";
import { joinRoom, RoomJoinError } from "@/lib/room-store";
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
    return NextResponse.json(room);
  } catch (error) {
    if (error instanceof RoomJoinError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }

    console.error("Room join failed.", error);
    return NextResponse.json(
      { error: "Could not join this room. Please try again." },
      { status: 503 },
    );
  }
}
