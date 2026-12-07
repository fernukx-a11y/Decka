import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { TelegramUser } from "./telegram-auth";

export type PrivacySettings = {
  privateProfile: boolean;
  allowTelegramLink: boolean;
  showMatchHistory: boolean;
};

export type UserAccount = {
  id: string;
  telegramId: string | null;
  firstName: string;
  lastName: string;
  username: string | null;
  photoUrl: string | null;
  privacy: PrivacySettings;
  createdAt: number;
  updatedAt: number;
};

export type MatchRecord = {
  id: string;
  roomId: string;
  game: string;
  playerIds: string[];
  result: "win" | "loss" | "finished";
  finishedAt: number;
};

type UserStoreData = {
  users: UserAccount[];
  matches: MatchRecord[];
};

const dataDirectory = path.join(process.cwd(), ".data");
const dataFile = path.join(dataDirectory, "d3cka.json");

function loadData(): UserStoreData {
  try {
    return JSON.parse(readFileSync(dataFile, "utf8")) as UserStoreData;
  } catch {
    return { users: [], matches: [] };
  }
}

function saveData(data: UserStoreData) {
  mkdirSync(dataDirectory, { recursive: true });
  writeFileSync(dataFile, JSON.stringify(data, null, 2), "utf8");
}

function createUser(telegram: TelegramUser | null, devName = "Игрок"): UserAccount {
  const now = Date.now();
  return {
    id: randomUUID(),
    telegramId: telegram ? String(telegram.id) : null,
    firstName: telegram?.first_name || devName,
    lastName: telegram?.last_name || "",
    username: telegram?.username || null,
    photoUrl: telegram?.photo_url || null,
    privacy: {
      privateProfile: false,
      allowTelegramLink: true,
      showMatchHistory: true,
    },
    createdAt: now,
    updatedAt: now,
  };
}

export function upsertTelegramUser(telegram: TelegramUser) {
  const data = loadData();
  let user = data.users.find((item) => item.telegramId === String(telegram.id));

  if (!user) {
    user = createUser(telegram);
    data.users.push(user);
  } else {
    user.firstName = telegram.first_name;
    user.lastName = telegram.last_name || "";
    user.username = telegram.username || null;
    user.photoUrl = telegram.photo_url || null;
    user.updatedAt = Date.now();
  }

  saveData(data);
  return user;
}

export function getOrCreateDevUser() {
  const data = loadData();
  let user = data.users.find((item) => item.telegramId === null);
  if (!user) {
    user = createUser(null);
    data.users.push(user);
  }
  saveData(data);
  return user;
}

export function getUserById(id: string) {
  return loadData().users.find((user) => user.id === id) || null;
}

export function updatePrivacy(
  id: string,
  privacy: Partial<PrivacySettings>,
) {
  const data = loadData();
  const user = data.users.find((item) => item.id === id);
  if (!user) return null;

  user.privacy = { ...user.privacy, ...privacy };
  user.updatedAt = Date.now();
  saveData(data);
  return user;
}

export function addMatch(match: Omit<MatchRecord, "id" | "finishedAt">) {
  const data = loadData();
  const record: MatchRecord = {
    ...match,
    id: randomUUID(),
    finishedAt: Date.now(),
  };
  data.matches.push(record);
  saveData(data);
  return record;
}

export function getMatchesForUser(id: string) {
  return loadData()
    .matches.filter((match) => match.playerIds.includes(id))
    .sort((a, b) => b.finishedAt - a.finishedAt);
}

export function getPublicProfile(id: string, viewerId: string | null) {
  const user = getUserById(id);
  if (!user) return null;

  const isOwner = viewerId === id;
  if (user.privacy.privateProfile && !isOwner) {
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      username: null,
      photoUrl: user.photoUrl,
      privateProfile: true,
      allowTelegramLink: false,
      showMatchHistory: false,
      matches: [],
      games: [],
    };
  }

  const matches = user.privacy.showMatchHistory || isOwner
    ? getMatchesForUser(id)
    : [];

  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    photoUrl: user.photoUrl,
    privateProfile: user.privacy.privateProfile,
    allowTelegramLink: user.privacy.allowTelegramLink,
    showMatchHistory: user.privacy.showMatchHistory,
    matches,
    games: [...new Set(matches.map((match) => match.game))],
  };
}
