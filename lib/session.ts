import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";

const SESSION_COOKIE = "d3cka_session";

function sessionSecret() {
  return (
    process.env.D3CKA_SESSION_SECRET ||
    process.env.DEPLOYMENT_SESSION_SECRET ||
    "development-only-change-in-production"
  );
}

export function createSessionValue(userId: string) {
  const timestamp = Date.now();
  const payload = `${userId}.${timestamp}`;
  const signature = createHmac("sha256", sessionSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${signature}`;
}

export function parseSessionValue(value: string) {
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [userId, timestamp, signature] = parts;
  const payload = `${userId}.${timestamp}`;
  const expected = createHmac("sha256", sessionSecret())
    .update(payload)
    .digest("hex");

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Date.now() - Number(timestamp) > 1000 * 60 * 60 * 24 * 30) return null;
  return userId;
}

export async function getSessionUserId() {
  const cookieStore = await cookies();
  const value = cookieStore.get(SESSION_COOKIE)?.value;
  return value ? parseSessionValue(value) : null;
}

export function sessionCookieName() {
  return SESSION_COOKIE;
}
