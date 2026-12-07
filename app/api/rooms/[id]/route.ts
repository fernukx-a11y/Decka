import { NextResponse } from "next/server";
import { getRoomStore } from "@/lib/room-store";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const room = getRoomStore().rooms.get(id);

  if (!room) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  return NextResponse.json(room);
}
