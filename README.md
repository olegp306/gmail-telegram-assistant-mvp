# Gmail assistant (MVP) + HTTP API

This app checks your Gmail inbox on a timer. It uses OpenAI to decide if an email is **important**. Important emails are saved in SQLite as tasks that need your OK (or your agent’s OK).

An **agent runtime** (for example OpenClaw) can read these tasks and act on them through a **REST API**.

## Environment variables

Copy `.env.example` to `.env` and fill in the values. You need at least:

- `API_BEARER_TOKEN`
- OpenAI keys
- Gmail OAuth settings

## How to run

```bash
npm install
npm run dev
```

For production:

```bash
npm run build
npm start
```

The HTTP server uses the port from `HTTP_PORT` (default **3001**).

## API

Most routes need this header:

`Authorization: Bearer <API_BEARER_TOKEN>`

### `GET /health`

No token. Use it to see if the service is up.

### `GET /approvals`

List approval tasks.

- **`status`** — If you skip this, you get items that still need a decision: `pending` and `regenerated`. You can also send a list with commas, for example `sent,ignored`.
- **`limit`** — From 1 to 100. Default is 50.
- **`after`** — For the next page, use the `approvalId` from `nextCursor` in the last response.
- **`include_full=1`** — Adds the full email text to each item. Without this, the list does not include `fullEmailText`.

### `POST /approvals/:approvalId/actions`

Send JSON like this:

```json
{
  "type": "send | regenerate | ignore | get_full",
  "replyText": "optional"
}
```

- **`send`** — Sends a reply in Gmail (creates a draft, then sends it). Uses `replyText` if you send it; otherwise it uses the saved `suggestedReply`. If the task is already `sent`, the answer is safe to repeat (`idempotent: true`). You can add header **`Idempotency-Key`** so a retry returns the same result for `send`.
- **`regenerate`** — Runs the AI again on the email and updates the draft text.
- **`ignore`** — Marks the task as ignored.
- **`get_full`** — Returns the full email body in JSON.

## Database note

The SQLite table still has old column names `telegram_*` for older installs. New rows use the value `openclaw` in `telegram_chat_id` as a placeholder.
