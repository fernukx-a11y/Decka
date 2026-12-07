import { NextResponse } from "next/server";
import { verifyTelegramInitData } from "@/lib/telegram-auth";
import { upsertTelegramUser } from "@/lib/user-store";
import { createSessionValue, sessionCookieName } from "@/lib/session";

function getSafeErrorDetails(error: unknown) {
  const errorName =
    error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
      ? error.name
      : "UnknownError";
  const errorCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{1,32}$/.test(error.code)
      ? error.code
      : undefined;

  return { errorName, ...(errorCode ? { errorCode } : {}) };
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { initData?: unknown }
    | null;
  const initData =
    typeof body?.initData === "string" ? body.initData : undefined;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;

  if (!initData || !botToken) {
    console.warn("[auth:telegram] Authentication rejected.", {
      reason: !initData ? "missing_init_data" : "missing_bot_token",
      initDataPresent: Boolean(initData),
      botTokenConfigured: Boolean(botToken),
    });
    return NextResponse.json(
      { error: "Telegram authentication is unavailable." },
      { status: 401 },
    );
  }

  let verified;
  try {
    verified = verifyTelegramInitData(initData, botToken);
  } catch (error) {
    console.error("[auth:telegram] Verification failed unexpectedly.", {
      stage: "init_data_verification",
      ...getSafeErrorDetails(error),
    });
    return NextResponse.json(
      { error: "Telegram authentication is temporarily unavailable." },
      { status: 503 },
    );
  }

  if (!verified) {
    console.warn("[auth:telegram] Authentication rejected.", {
      reason: "invalid_init_data",
    });
    return NextResponse.json(
      { error: "Invalid Telegram initData." },
      { status: 401 },
    );
  }

  const authDate = verified.authDate * 1000;
  if (!authDate || Date.now() - authDate > 1000 * 60 * 60 * 24) {
    console.warn("[auth:telegram] Authentication rejected.", {
      reason: "expired_init_data",
    });
    return NextResponse.json(
      { error: "Telegram authentication has expired." },
      { status: 401 },
    );
  }

  try {
    const user = await upsertTelegramUser(verified.user);
    const response = NextResponse.json({
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        username: user.username,
        photoUrl: user.photoUrl,
      },
    });

    response.cookies.set(sessionCookieName(), createSessionValue(user.id), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return response;
  } catch (error) {
    console.error("[auth:telegram] User persistence or session creation failed.", {
      stage: "user_persistence_or_session_creation",
      ...getSafeErrorDetails(error),
    });
    return NextResponse.json(
      { error: "Telegram authentication could not be completed." },
      { status: 503 },
    );
  }
}
