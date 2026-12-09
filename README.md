# D3cka

D3cka — масштабируемая платформа карточных игр для браузера и Telegram Mini App.

## Текущий этап

Реализованы:

- Главная страница и каталог игр.
- Страницы Дурака, UNO и покера.
- Меню режимов Дурака.
- Система навигации платформы.
- Заглушки друзей, профиля, истории и настроек.
- Базовые серверные API-комнаты и очередь соперников.
- Адаптация интерфейса для мобильных устройств и Telegram WebApp.

Игровая механика Дурака пока не реализована.

Для Telegram Mini App серверно задаются `TELEGRAM_BOT_TOKEN` и `D3CKA_SESSION_SECRET`. Neon подключается через `DATABASE_URL` (pooled) и `DATABASE_URL_UNPOOLED` (direct, migrations). В обычном браузере используется dev-сессия без передачи Telegram-данных.

## Database

Drizzle schema is in `db/schema.ts`; SQL migrations are generated into `drizzle/`.

```powershell
npm.cmd run db:generate
npm.cmd run db:migrate
```

Migrations use `DATABASE_URL_UNPOOLED` where available. Application queries use the pooled `DATABASE_URL`, including on Vercel.

## Стек

- Next.js 16 и React 19
- TypeScript
- CSS без UI-фреймворка
- Next.js Route Handlers для серверных API
- In-memory хранилища для прототипа комнат и очереди

После перехода к полноценному multiplayer хранилище будет заменено PostgreSQL и Redis, а синхронизация — на WebSocket.

## Запуск

```powershell
npm.cmd install
npm.cmd run dev
```

Приложение откроется по адресу `http://localhost:3000`.

Production-сборка:

```powershell
npm.cmd run build
npm.cmd start
```

Vercel задаёт проверку устаревших readiness-сессий через Cron каждую минуту
(`vercel.json`). Перед развёртыванием задайте в окружении Vercel случайный
`CRON_SECRET`; запросы без `Authorization: Bearer <CRON_SECRET>` отклоняются.
