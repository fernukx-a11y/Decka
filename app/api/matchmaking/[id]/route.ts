import { NextResponse } from "next/server";
import { getRoomStore } from "@/lib/room-store";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const entry = getRoomStore().queues.get(id);

  if (!entry) {
    return NextResponse.json({ status: "cancelled" });
  }

  if (entry.roomId) {
    return NextResponse.json({ status: "matched", roomId: entry.roomId });
  }

  return NextResponse.json({ status: "queued", queueId: id });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  getRoomStore().queues.delete(id);
  return NextResponse.json({ status: "cancelled" });
}
