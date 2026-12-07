export type GameStatus = "available" | "soon";

export type GameDefinition = {
  slug: string;
  title: string;
  shortTitle: string;
  description: string;
  status: GameStatus;
  accent: "red" | "blue" | "gold";
};

export const games: GameDefinition[] = [
  {
    slug: "durak",
    title: "Дурак",
    shortTitle: "Д",
    description: "Классическая русская карточная игра",
    status: "available",
    accent: "red",
  },
  {
    slug: "uno",
    title: "UNO",
    shortTitle: "U",
    description: "Весёлая игра на скорость и внимание",
    status: "soon",
    accent: "blue",
  },
  {
    slug: "poker",
    title: "Покер",
    shortTitle: "P",
    description: "Коллекционная карточная стратегия",
    status: "soon",
    accent: "gold",
  },
];
