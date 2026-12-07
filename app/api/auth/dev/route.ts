import { NextResponse } from "next/server";
import { getOrCreateDevUser } from "@/lib/user-store";
import { createSessionValue, sessionCookieName } from "@/lib/session";

export async function POST() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Dev authentication is disabled." },
      { status: 403 },
    );
  }

  const user = await getOrCreateDevUser();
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
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
