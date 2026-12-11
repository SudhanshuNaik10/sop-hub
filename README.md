# SOP Hub

One place for company SOPs: which version is current, and who has acknowledged it.
Next.js (App Router), TypeScript, PostgreSQL.

## Run it (only Docker Desktop needed)

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it.
2. Open a terminal in this folder and run:

```bash
docker compose up --build
```

The first run takes a few minutes. Then open:

- App: http://localhost:3000
- Emails the app sends (captured, nothing leaves the laptop): http://localhost:8025

Stop with `Ctrl+C`. `docker compose down -v` also erases the data.

## Demo logins

Password for all: `Demo@12345`

| Company | Admin | Second admin | Employee |
|---|---|---|---|
| Northwind | admin@northwind.test | admin2@northwind.test | employee@northwind.test |
| Bluepeak | admin@bluepeak.test | admin2@bluepeak.test | employee@bluepeak.test |
| Cedar | admin@cedar.test | admin2@cedar.test | employee@cedar.test |

`multi@sophub.test` is an employee of Northwind and an admin of Bluepeak.

## Try the edit conflict

Open the same SOP's Edit page as `admin@northwind.test` in one browser and as `admin2@northwind.test`
in a private window. Save in the first, then in the second. The second save is rejected and the typed
text stays on screen.

## Reminders

The `worker` service checks every minute. A reminder is due 7 days after publication and is sent only
during the employee's shift hours on weekdays, so a fresh install sends nothing for a week.
`tests/reminders.test.ts` covers this by moving the clock.

## Development without Docker

Needs Node 22.

```bash
npm ci
npm test          # starts a temporary PostgreSQL from node_modules
npm run typecheck
npm run build
```

Running `npm run dev` also needs a PostgreSQL server and the variables in `.env.example`.

## Load test

See [LOADTEST.md](LOADTEST.md).

## API

OpenAPI 3.1 document at `/api/openapi` while the app runs. A test fails if a route is missing from it.

## Deploy (free tier) — not yet tried

1. Create a PostgreSQL database (for example on Neon).
2. Create a web service (for example on Render) from this repository, using the Dockerfile.
3. Set `ADMIN_DATABASE_URL` (the owner connection), `APP_DB_PASSWORD` (a long random value),
   `DATABASE_URL` (the same database, user `sop_app`, that password), `APP_URL` (the https address),
   `CRON_SECRET`, and `SMTP_URL` for real email.
4. Start command: `npm run migrate && npm run seed && npm start`
5. Free hosts sleep, so call `GET /api/cron/reminders` with header `Authorization: Bearer <CRON_SECRET>`
   every 15 minutes from a scheduler instead of running the worker.

## Layout

| Path | Contents |
|---|---|
| `db/migrations` | Schema, immutability triggers, permissions |
| `src/lib/services` | All business rules; pages and API both call these |
| `src/lib/auth.ts` | Sessions and the company/role check |
| `src/lib/api` | Routes and OpenAPI description |
| `src/app` | Pages |
| `tests` | Isolation, versions, reminders |

Design reasoning is in [DECISIONS.md](DECISIONS.md).
