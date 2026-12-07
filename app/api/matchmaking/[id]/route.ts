import { NextResponse } from "next/server";
import { cancelQueueEntry, getQueueStatus } from "@/lib/room-store";
import { getSessionUserId } from "@/lib/session";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  const entry = await getQueueStatus(id, userId);

  if (!entry) {
    return NextResponse.json({ error: "Queue entry not found." }, { status: 404 });
  }

  if (entry.status === "matched" && entry.roomId) {
    return NextResponse.json({
      status: "matched",
      roomId: entry.roomId,
      queueId: entry.id,
    });
  }

  return NextResponse.json({ status: entry.status, queueId: entry.id });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  const result = await cancelQueueEntry(id, userId);
  if (!result) {
    return NextResponse.json({ error: "Queue entry not found." }, { status: 404 });
  }
  return NextResponse.json({
    status: result.status,
    ...(result.roomId ? { roomId: result.roomId } : {}),
  });
}
