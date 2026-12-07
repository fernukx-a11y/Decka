export type Room = {
  id: string;
  game: string;
  mode: "1v1";
  private: boolean;
  playerIds: string[];
  status: "waiting" | "ready";
  createdAt: number;
};

export type QueueEntry = {
  id: string;
  game: string;
  mode: "1v1";
  playerId: string;
  roomId: string | null;
  createdAt: number;
};

type Store = {
  rooms: Map<string, Room>;
  queues: Map<string, QueueEntry>;
};

const storeKey = Symbol.for("d3cka.room-store");

export function getRoomStore(): Store {
  const globalStore = globalThis as typeof globalThis & { [storeKey]: Store };
  if (!globalStore[storeKey]) {
    globalStore[storeKey] = {
      rooms: new Map(),
      queues: new Map(),
    };
  }
  return globalStore[storeKey];
}
