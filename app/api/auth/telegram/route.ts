import { NextResponse } from "next/server";
import { verifyTelegramInitData } from "@/lib/telegram-auth";
import { upsertTelegramUser } from "@/lib/user-store";
import { createSessionValue, sessionCookieName } from "@/lib/session";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { initData?: string } | null;
  const initData = body?.initData;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;

  if (!initData || !botToken) {
    return NextResponse.json(
      { error: "Telegram authentication is unavailable." },
      { status: 401 },
    );
  }

  const verified = verifyTelegramInitData(initData, botToken);
  if (!verified) {
    return NextResponse.json(
      { error: "Invalid Telegram initData." },
      { status: 401 },
    );
  }

  const authDate = verified.authDate * 1000;
  if (!authDate || Date.now() - authDate > 1000 * 60 * 60 * 24) {
    return NextResponse.json(
      { error: "Telegram authentication has expired." },
      { status: 401 },
    );
  }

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
}
