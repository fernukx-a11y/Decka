# Архитектура

## Модули

- `app` — страницы Next.js и серверные Route Handlers.
- `components` — общий интерфейс платформы и игровое меню.
- `lib/games.ts` — реестр доступных карточных игр.
- `lib/db.ts` — PostgreSQL pool, транзакции и Vercel Fluid pool lifecycle.
- `lib/room-store.ts` — PostgreSQL persistence for rooms and matchmaking.
- `lib/user-store.ts` — PostgreSQL persistence for accounts, privacy and match history.
- `db/schema.ts` — Drizzle schema source for SQL migrations.
- `drizzle/` — versioned database migrations.
- `docs` — проектная документация.

## Реестр игр

Новые игры добавляются в `lib/games.ts`. Страница `/games/[slug]` получает описание и состояние игры из общего реестра.

Доступные игры должны получать собственный набор экранов, модуль игровых правил и обработку multiplayer-состояния. Общая платформа и навигация при этом не должны переписываться.

## Комнаты

Сейчас API предоставляет прототип комнат:

- `POST /api/rooms` — создать приватную комнату.
- `GET /api/rooms/[id]` — получить комнату.
- `POST /api/matchmaking` — поставить игрока в очередь или объединить с соперником.
- `GET /api/matchmaking/[id]` — проверить состояние поиска.
- `DELETE /api/matchmaking/[id]` — отменить поиск.

Комнаты, участники, очередь поиска, пользователи и история матчей хранятся в PostgreSQL. Очередь пары транзакционно сериализуется короткой advisory transaction lock по игре/режиму, а активный игрок защищен уникальным partial index. Redis для текущей очереди не требуется.

## Telegram

Секреты Telegram не используются во frontend. Клиент передает исходный `initData` в `/api/auth/telegram`, после чего сервер проверяет подпись HMAC-SHA256 с серверным bot-токеном.

Telegram-пользователь связывается с внутренним UUID и сохраняется в PostgreSQL. Не публикуйте `telegram_id` в API; публичные ответы профиля используют внутренний UUID и поля, разрешённые privacy-настройками.
