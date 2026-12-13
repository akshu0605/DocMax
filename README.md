# DocMax

DocMax is a multi-tenant document review app with Manager and Client portals, email invitations, team-scoped approvals, authenticated file access, document summaries, optional AI insights, and Google Drive import.

## Team workflow

- A Manager creates a workspace and review team.
- The Manager invites Clients by work email. Invitations expire after seven days; Clients set their own passwords when accepting.
- A Client must accept an invitation before signing in. Their uploads go to the inviting Manager’s review queue.
- Every new upload receives an automatic text summary. With `GEMINI_API_KEY`, DocMax also creates an AI summary and insights. Both the Client and assigned Manager can view summaries.

## Requirements

- Node.js 20 or newer, or Docker Engine with Docker Compose
- PostgreSQL 14 or newer (Supabase PostgreSQL supported)
- SMTP credentials for production invitations and notifications
- Persistent file storage mounted at `UPLOADS_DIR`

## Local development

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Without `DATABASE_URL`, non-production mode uses an in-memory demo workspace. Its data resets when the API restarts. Demo Manager: `manager@vit.in` / `manager`; demo Client: `client@vit.in` / `DocMax2026!`. Demo invitations appear in Team & access as copyable local links.

For a persistent PostgreSQL database, set `DATABASE_URL` in `.env`, then run:

```powershell
npm run db:generate
npm run db:push
npm run dev
```

`db:seed` creates known demo accounts and deletes/recreates the seeded demo workspace documents. **Do not run it against production data.**

## Supabase connection

1. In Supabase, open **Connect** and choose **ORM → Prisma → Session pooler**. This pooler is for IPv4 connections; use the exact host, port, username, and database Supabase displays.
2. Copy the PostgreSQL URI into the private `.env` file or your hosting provider’s environment settings. Replace the password placeholder there, not in chat. Add `?sslmode=require` (or `&sslmode=require` if the URI already has query parameters).
3. Set `DATABASE_URL` to that URI. Do not commit `.env` or expose the database password in frontend variables.
4. Create the tables by running `npm run db:push` once against the new Supabase project. Never run `npm run db:seed` on production data.

The Prisma PostgreSQL adapter uses the connection string from `DATABASE_URL`. Supabase’s Prisma instructions use `PrismaPg` with `@prisma/adapter-pg`; see [Supabase Prisma setup](https://supabase.com/docs/guides/database/prisma) and [Supabase connection methods](https://supabase.com/docs/guides/database/connecting-to-postgres).

## Production deployment with Docker

1. Create a Supabase PostgreSQL project and use its Session pooler URI in `DATABASE_URL`.
2. Copy `.env.example` to `.env` and set a random `JWT_SECRET` of at least 32 characters, HTTPS `APP_URL` and `CLIENT_ORIGIN`, `UPLOADS_DIR`, `SMTP_HOST`, and `SMTP_FROM`. Configure SMTP authentication if your mail provider requires it.
3. Use durable file storage for `UPLOADS_DIR`; the Compose file includes a named volume for a single-host deployment. Back it up separately from the database. For multi-instance hosting, use shared/object storage instead of a local volume.
4. If enabling Drive import, set the `VITE_GOOGLE_*` values before building the image.
5. Apply the schema and start the app:

```powershell
docker compose build
docker compose run --rm docmax npm run db:push
docker compose up -d
```

The API serves the frontend and `/api` from the same origin on port `4000`, bound to localhost. Put an HTTPS reverse proxy in front and set `TRUST_PROXY=true` behind a trusted proxy. Do not expose the app directly without TLS. Production refuses to start if its database, mail, upload storage, or secret settings are missing.

## Google Drive setup

Enable Google Picker API and Google Drive API in Google Cloud; create a browser OAuth client and API key, and note the project number. Set `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`, and `VITE_GOOGLE_APP_ID` before building the frontend. Register the deployed HTTPS origin as an authorized JavaScript origin and restrict the API key by website and API. Users grant Drive access in the picker; DocMax imports PDF, DOCX, TXT, or Google Docs/Sheets/Slides exports into its normal upload flow. See [Google Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker) and [Drive download/export](https://developers.google.com/workspace/drive/api/guides/manage-downloads).

## Configuration

- `DATABASE_URL`: private PostgreSQL connection URI. For Supabase, use the Session pooler URI with TLS enabled.
- `JWT_SECRET`: private signing key, at least 32 characters in production.
- `APP_URL` and `CLIENT_ORIGIN`: public HTTPS app origin.
- `UPLOADS_DIR`: durable file directory. Uploaded PDF, DOCX, and TXT files are limited to 20 MB.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: invitation and workflow email delivery.
- `GEMINI_API_KEY`: optional Gemini summaries and compliance analysis. Without it, DocMax extracts a short summary from readable file text; AI scores and insights are unavailable.
- `VITE_GOOGLE_API_KEY`, `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_APP_ID`: Google Picker build-time settings. Restrict the API key by website and API.
- `PORT`: API port, defaults to `4000`.
- `TRUST_PROXY`: set `true` only behind a trusted reverse proxy.

## API overview

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/accept-invitation`, `GET /api/auth/me`
- `GET /api/teams`, `POST /api/teams`
- `GET /api/settings/users`, `GET/POST/DELETE /api/settings/invitations` (Manager only)
- `GET /api/documents`, `GET /api/documents/:id`, `POST /api/documents`, `POST /api/documents/:id/versions`
- `POST /api/documents/:id/analyze`, `POST /api/documents/:id/decision`, `GET /api/versions/:id/file`

Every document operation is scoped to the uploader or assigned Manager. Role checks run on the API, and file downloads use an authenticated route.
