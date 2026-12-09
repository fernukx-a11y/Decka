import { NextResponse } from "next/server";

import {
  cleanupExpiredDurakReadinesses,
  confirmDurakReady,
  createDurakReadiness,
  DurakReadinessError,
  getDurakReadinessState,
} from "@/lib/durak-readiness-store";
import { getRoomById } from "@/lib/room-store";
import { getSessionUserId } from "@/lib/session";

function readinessErrorResponse(error: DurakReadinessError) {
  switch (error.code) {
    case "ROOM_NOT_FOUND":
    case "READINESS_NOT_FOUND":
      return NextResponse.json(
        { error: "Readiness session not found." },
        { status: 404 },
      );
    case "NOT_PARTICIPANT":
      return NextResponse.json(
        { error: "You are not a participant in this room." },
        { status: 403 },
      );
    case "READINESS_EXPIRED":
      return NextResponse.json(
        { error: "Readiness time has expired." },
        { status: 409 },
      );
    case "ROOM_NOT_READY":
    case "INVALID_STATE":
      return NextResponse.json(
        { error: "Readiness state is invalid." },
        { status: 409 },
      );
  }
}

export function logReadinessError(stage: "get" | "post", error: unknown) {
  const pgError =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : undefined;
  const message =
    error instanceof Error
      ? error.message
      : "Unknown readiness error";
  const name =
    error instanceof Error
      ? error.name
      : "UnknownError";
  console.error("[readiness]", {
    stage,
    errorName: name,
    errorMessage: message,
    ...(pgError ? { postgresCode: pgError } : {}),
  });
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
    await cleanupExpiredDurakReadinesses();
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
    if (room.status !== "ready") {
      return NextResponse.json(
        { error: "Room is waiting for the second player." },
        { status: 409 },
      );
    }

    await createDurakReadiness(id);
    const state = await getDurakReadinessState(id, userId);
    return NextResponse.json(state);
  } catch (error) {
    if (error instanceof DurakReadinessError) {
      return readinessErrorResponse(error);
    }
    logReadinessError("get", error);
    return NextResponse.json(
      { error: "Readiness state is temporarily unavailable." },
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
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    body.action !== "ready"
  ) {
    return NextResponse.json(
      { error: "Invalid readiness request." },
      { status: 400 },
    );
  }

  try {
    await cleanupExpiredDurakReadinesses();
    const room = await getRoomById(id);
    if (!room) {
      return NextResponse.json({ error: "Room not found." }, { status: 404 });
    }
    if (room.game !== "durak" || room.status !== "ready") {
      return NextResponse.json(
        { error: "Readiness is not available for this room." },
        { status: 409 },
      );
    }

    await createDurakReadiness(id);
    const state = await confirmDurakReady(id, userId);
    return NextResponse.json(state);
  } catch (error) {
    if (error instanceof DurakReadinessError) {
      return readinessErrorResponse(error);
    }
    logReadinessError("post", error);
    return NextResponse.json(
      { error: "Readiness could not be updated." },
      { status: 503 },
    );
  }
}
