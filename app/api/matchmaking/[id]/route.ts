import { NextResponse } from "next/server";
import { cancelQueueEntry, getQueueStatus } from "@/lib/room-store";
import { createDurakReadiness, DurakReadinessError } from "@/lib/durak-readiness-store";
import { cleanupExpiredDurakReadinesses } from "@/lib/durak-readiness-store";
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
  await cleanupExpiredDurakReadinesses();
  const entry = await getQueueStatus(id, userId);

  if (!entry) {
    return NextResponse.json({ error: "Queue entry not found." }, { status: 404 });
  }

  if (entry.status !== "queued") {
    console.info("[matchmaking:poll-terminal]", {
      status: entry.status,
      hasRoomId: Boolean(entry.roomId),
    });
  } else if (entry.remainingSeconds % 60 === 0) {
    console.info("[matchmaking:poll-queued]", {
      status: entry.status,
      remainingSeconds: entry.remainingSeconds,
    });
  }

  if (entry.status === "matched" && entry.roomId) {
    try {
      await createDurakReadiness(entry.roomId);
    } catch (error) {
      if (error instanceof DurakReadinessError) {
        if (error.code === "INVALID_STATE") {
          return NextResponse.json(
            { error: "Game state is invalid." },
            { status: 409 },
          );
        }
        if (error.code === "ROOM_NOT_FOUND") {
          return NextResponse.json(
            { error: "Room not found." },
            { status: 404 },
          );
        }
      }
      console.error("Failed to initialize matched Durak game.");
      return NextResponse.json(
        { error: "Game state is temporarily unavailable." },
        { status: 503 },
      );
    }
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
