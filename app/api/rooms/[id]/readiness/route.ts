import { NextResponse } from "next/server";

import {
  confirmDurakReady,
  DurakReadinessError,
  getDurakReadinessState,
  type DurakReadinessPublicState,
} from "@/lib/durak-readiness-store";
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

type ReadinessApiDependencies = {
  getState: (
    roomId: string,
    userId: string,
  ) => Promise<DurakReadinessPublicState>;
  confirmReady: (
    roomId: string,
    userId: string,
  ) => Promise<DurakReadinessPublicState>;
};

const readinessApiDependencies: ReadinessApiDependencies = {
  getState: getDurakReadinessState,
  confirmReady: confirmDurakReady,
};

export async function getReadinessResponse(
  userId: string | null,
  roomId: string,
  dependencies = readinessApiDependencies,
  logMatchmakingVerificationFailure = false,
) {
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const state = await dependencies.getState(roomId, userId);
    if (
      logMatchmakingVerificationFailure &&
      !hasValidMatchmakingReadinessState(state, roomId)
    ) {
      const users = new Set(state.players.map((player) => player.userId));
      const seats = new Set(state.players.map((player) => player.seat));
      console.warn("[readiness:matchmaking-verification]", {
        roomIdMatches: state.roomId === roomId,
        status: state.status,
        remainingSeconds: state.remainingSeconds,
        playerCount: state.players.length,
        distinctUserCount: users.size,
        distinctSeatCount: seats.size,
        seats: state.players.map((player) => player.seat),
      });
    }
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

function hasValidMatchmakingReadinessState(
  state: DurakReadinessPublicState,
  roomId: string,
) {
  const users = new Set(state.players.map((player) => player.userId));
  const seats = new Set(state.players.map((player) => player.seat));
  const active =
    state.status === "started" ||
    (state.status === "waiting" && state.remainingSeconds > 0);

  return (
    state.roomId === roomId &&
    active &&
    state.players.length === 2 &&
    users.size === 2 &&
    seats.size === 2 &&
    state.players.every((player) => player.seat === 0 || player.seat === 1)
  );
}

export async function postReadinessResponse(
  userId: string | null,
  roomId: string,
  dependencies = readinessApiDependencies,
) {
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    return NextResponse.json(
      await dependencies.confirmReady(roomId, userId),
    );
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
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  return getReadinessResponse(
    userId,
    id,
    readinessApiDependencies,
    request.headers.get("x-matchmaking-room-verification") === "1",
  );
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

  return postReadinessResponse(userId, id);
}
