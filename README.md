# Gmail assistant (MVP) + HTTP API

Сервис опрашивает Gmail, прогоняет письма через OpenAI и складывает **важные** в SQLite как задачи на одобрение. Агент (например OpenClaw) забирает их через **REST API**.

## Переменные окружения

См. `.env.example`. Обязательно: `API_BEARER_TOKEN`, ключи OpenAI и Gmail OAuth.

## Запуск

```bash
npm install
npm run dev
# или: npm run build && npm start
```

По умолчанию HTTP слушает порт `HTTP_PORT` (3001).

## Эндпоинты

Все запросы к API (кроме `/health`) требуют заголовок:

`Authorization: Bearer <API_BEARER_TOKEN>`

### `GET /health`

Без авторизации. Проверка живости.

### `GET /approvals`

- `status` — по умолчанию `pending`: выборка статусов `pending` и `regenerated` (ожидают решения). Можно передать список через запятую: `sent`, `ignored`, и т.д.
- `limit` — 1…100, по умолчанию 50.
- `after` — курсор: `approvalId` последней записи с предыдущей страницы (ключ `nextCursor` в ответе).
- `include_full=1` — включить `fullEmailText` в каждый элемент (иначе в списке его нет).

### `POST /approvals/:approvalId/actions`

Тело JSON:

```json
{ "type": "send" | "regenerate" | "ignore" | "get_full", "replyText": "опционально" }
```

- **send** — ответ в Gmail (черновик + отправка). Текст: `replyText` или сохранённый `suggestedReply`. Повтор при уже `sent` → `idempotent: true`. Заголовок `Idempotency-Key` кэширует успешный ответ `send` для ретраев.
- **regenerate** — заново проанализировать письмо и обновить черновик.
- **ignore** — пометить как проигнорированное.
- **get_full** — вернуть полный текст письма в JSON.

## Совместимость со схемой БД

Колонки `telegram_*` в SQLite оставлены для старых баз; новые записи получают заглушку `openclaw` в `telegram_chat_id`.
