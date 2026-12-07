import { createHmac, timingSafeEqual } from "node:crypto";

export type TelegramUser = {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
};

export type VerifiedTelegramData = {
  user: TelegramUser;
  authDate: number;
};

export function parseTelegramInitData(initData: string): VerifiedTelegramData | null {
  const params = new URLSearchParams(initData);
  const userJson = params.get("user");
  if (!userJson) return null;

  try {
    const user = JSON.parse(userJson) as TelegramUser;
    if (!Number.isFinite(user.id) || !user.first_name) return null;
    return { user, authDate: Number(params.get("auth_date") || 0) };
  } catch {
    return null;
  }
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string,
): VerifiedTelegramData | null {
  if (!botToken) return null;

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) return null;

  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData")
    .update(botToken)
    .digest();
  const calculatedHash = createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const received = Buffer.from(receivedHash, "utf8");
  const calculated = Buffer.from(calculatedHash, "utf8");
  if (received.length !== calculated.length) return null;
  if (!timingSafeEqual(received, calculated)) return null;

  return parseTelegramInitData(initData);
}
