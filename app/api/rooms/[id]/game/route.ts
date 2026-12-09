import { NextResponse } from "next/server";

import { createDurakGame, DurakStoreError } from "@/lib/durak-store";
import {
  getDurakGameState,
  parseDurakStoreAction,
  performDurakMove,
} from "@/lib/durak-store";
import { getRoomById } from "@/lib/room-store";
import { getSessionUserId } from "@/lib/session";

export function durakStoreErrorResponse(error: DurakStoreError) {
  switch (error.code) {
    case "ROOM_NOT_FOUND":
    case "GAME_NOT_FOUND":
      return NextResponse.json({ error: "Game not found." }, { status: 404 });
    case "NOT_PARTICIPANT":
      return NextResponse.json(
        { error: "You are not a participant in this room." },
        { status: 403 },
      );
    case "STALE_VERSION":
      return NextResponse.json(
        { error: "Game state is outdated." },
        { status: 409 },
      );
    case "ROOM_NOT_READY":
      return NextResponse.json(
        { error: "Room is not ready." },
        { status: 409 },
      );
    case "INVALID_MOVE":
      return NextResponse.json(
        { error: "This move is not allowed." },
        { status: 422 },
      );
    case "INVALID_STATE":
      return NextResponse.json(
        { error: "Game state is invalid." },
        { status: 409 },
      );
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  try {
    const room = await getRoomById(id);
    if (!room) {
      return NextResponse.json({ error: "Room not found." }, { status: 404 });
    }
    if (room.game !== "durak") {
      return NextResponse.json(
        { error: "This room is not a Durak game." },
        { status: 400 },
      );
    }
    if (room.status === "ready") {
      await createDurakGame(room.id);
    }

    const state = await getDurakGameState(room.id, userId);
    return NextResponse.json(state);
  } catch (error) {
    if (error instanceof DurakStoreError) {
      return durakStoreErrorResponse(error);
    }
    console.error("Failed to load Durak game state.");
    return NextResponse.json(
      { error: "Game state is temporarily unavailable." },
      { status: 503 },
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const action = parseDurakStoreAction(body);
  if (!action) {
    return NextResponse.json(
      { error: "Invalid move request." },
      { status: 400 },
    );
  }

  try {
    const room = await getRoomById(id);
    if (!room) {
      return NextResponse.json({ error: "Room not found." }, { status: 404 });
    }
    if (room.game !== "durak") {
      return NextResponse.json(
        { error: "This room is not a Durak game." },
        { status: 400 },
      );
    }
    if (room.status === "ready") {
      await createDurakGame(room.id);
    }

    const state = await performDurakMove(id, userId, action);
    return NextResponse.json(state);
  } catch (error) {
    if (error instanceof DurakStoreError) {
      return durakStoreErrorResponse(error);
    }
    console.error("Failed to perform Durak move.");
    return NextResponse.json(
      { error: "Move could not be processed." },
      { status: 503 },
    );
  }
}
