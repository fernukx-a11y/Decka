import { NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/session";
import { getPublicProfile } from "@/lib/user-store";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const viewerId = await getSessionUserId();
  const profile = await getPublicProfile(id, viewerId);

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  return NextResponse.json({ profile });
}
