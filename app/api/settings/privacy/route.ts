import { NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/session";
import { updatePrivacy } from "@/lib/user-store";

export async function PATCH(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const body = await request.json();
  const privacy = {
    ...(typeof body.privateProfile === "boolean"
      ? { privateProfile: body.privateProfile }
      : {}),
    ...(typeof body.allowTelegramLink === "boolean"
      ? { allowTelegramLink: body.allowTelegramLink }
      : {}),
    ...(typeof body.showMatchHistory === "boolean"
      ? { showMatchHistory: body.showMatchHistory }
      : {}),
  };

  const user = await updatePrivacy(userId, privacy);
  if (!user) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  return NextResponse.json({ privacy: user.privacy });
}
