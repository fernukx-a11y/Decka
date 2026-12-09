import { NextResponse } from "next/server";

import { cleanupExpiredDurakReadinesses } from "@/lib/durak-readiness-store";

export async function runReadinessCleanup(
  request: Request,
  secret = process.env.CRON_SECRET,
  cleanup = cleanupExpiredDurakReadinesses,
) {
  if (!secret) {
    return NextResponse.json(
      { error: "Readiness cleanup is not configured." },
      { status: 503 },
    );
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const expired = await cleanup();
    return NextResponse.json({ expired });
  } catch (error) {
    console.error("[readiness-cleanup] Cleanup failed.", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage:
        error instanceof Error ? error.message : "Unknown cleanup error",
      ...(typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
        ? { postgresCode: error.code }
        : {}),
    });
    return NextResponse.json(
      { error: "Readiness cleanup failed." },
      { status: 503 },
    );
  }
}

export async function GET(request: Request) {
  return runReadinessCleanup(request);
}
