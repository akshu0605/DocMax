# DocMax

DocMax is a multi-tenant document review app with Manager and Client portals, email invitations, team-scoped approvals, authenticated file access, document summaries, optional AI insights, and Google Drive import.

## How teams and invitations work

- A person creates a workspace as its first Manager. DocMax creates that Manager’s review team at signup.
- A Manager invites a Client by work email. The invitation link is single-use and expires after seven days; the Client sets their own password when they accept it.
- A Client must accept a Manager’s invitation before signing in. Their documents are automatically assigned to that Manager’s review queue.
- A new upload automatically receives a short text-based summary. With `GEMINI_API_KEY`, DocMax also creates an AI summary and compliance insights. Both Client and assigned Manager can view the summary.
- Email notifications tell Clients when an invitation is sent or a review is decided, and tell Managers when a new request arrives.

## Requirements

- Node.js 20 or newer, or Docker Engine with Docker Compose
- SQL Server 2019 or newer for persistent accounts and documents
- SMTP credentials for production invitations and review notifications
- Persistent disk mounted at `UPLOADS_DIR` for uploaded documents

## Local development

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Without `DATABASE_URL`, non-production mode uses an in-memory demo workspace. Its data resets when the API restarts. Demo Manager: `manager@vit.in` / `manager`; demo Client: `client@vit.in` / `DocMax2026!`. Demo invitations appear in Team & access as copyable local links instead of sending email.

For SQL Server development, configure the database variables in `.env`, then run:

```powershell
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

`db:seed` creates known demo accounts and deletes/recreates the seeded demo workspace documents. **Do not run it against production data.**

## Production deployment with Docker

1. Create a SQL Server database and a database account with access to it.
2. Copy `.env.example` to `.env` and replace the sample values. Production startup requires `DATABASE_URL`, `DB_SERVER`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, a random `JWT_SECRET` of at least 32 characters, HTTPS `APP_URL` and `CLIENT_ORIGIN`, a persistent `UPLOADS_DIR`, `SMTP_HOST`, and `SMTP_FROM`. Configure SMTP authentication if your mail provider requires it.
3. Point `UPLOADS_DIR` at the Compose volume or another durable mounted directory. Back up this volume along with SQL Server. Keep a single app instance unless all instances share the same durable file store.
4. If Google Drive import is enabled, set the three `VITE_GOOGLE_*` values before building the image (these are build-time settings).
5. Apply the database schema once, then start DocMax:

```powershell
docker compose build
docker compose run --rm docmax npm run db:push
docker compose up -d
```

The API serves the built frontend and `/api` from the same origin on port `4000`. Put an HTTPS reverse proxy in front of it and set `TRUST_PROXY=true` when behind a trusted proxy. Do not expose the container directly to the public internet without TLS. Production mode refuses to start if its required database, mail, upload-storage, or secret configuration is missing.

You can also build the frontend with `npm run build` and run the API with `npm start`, but the static frontend host must proxy `/api` to the API and the API must have access to persistent file storage.

## Google Drive setup

Google Drive import uses the Google Picker. In Google Cloud, enable the Google Picker API and Google Drive API; create a browser OAuth client, an API key, and note the project number. Set `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`, and `VITE_GOOGLE_APP_ID` before the frontend/Docker image is built. Register the deployed HTTPS origin as an authorized JavaScript origin. Restrict the API key to the deployed domain and `https://docs.google.com/*`, and restrict it to the Picker and Drive APIs. Users grant Drive access when they open the picker; DocMax imports the selected PDF, DOCX, TXT, or Google Docs/Sheets/Slides export into its normal upload flow. [Google Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker) · [Drive download and export](https://developers.google.com/workspace/drive/api/guides/manage-downloads).

Without these three Google settings, the Drive button stays disabled; regular file uploads still work.

## Configuration

- `DATABASE_URL` and `DB_*`: Prisma and SQL Server connection settings.
- `JWT_SECRET`: private signing key, at least 32 characters in production.
- `APP_URL` and `CLIENT_ORIGIN`: public HTTPS app origin.
- `UPLOADS_DIR`: durable file directory. Uploaded PDF, DOCX, and TXT files are limited to 20 MB.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: invitation and workflow email delivery.
- `GEMINI_API_KEY`: optional Gemini summaries and compliance analysis. Without it, DocMax extracts a short summary from readable file text; AI scores and insights are unavailable.
- `VITE_GOOGLE_API_KEY`, `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_APP_ID`: Google Picker settings, embedded into the frontend at build time. Restrict the API key by website and API.
- `PORT`: API port, defaults to `4000`.
- `TRUST_PROXY`: set `true` only behind a trusted reverse proxy.

## API overview

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/accept-invitation`, `GET /api/auth/me`
- `GET /api/teams`, `POST /api/teams`
- `GET /api/settings/users`, `GET/POST/DELETE /api/settings/invitations` (Manager only)
- `GET /api/documents`, `GET /api/documents/:id`, `POST /api/documents`, `POST /api/documents/:id/versions`
- `POST /api/documents/:id/analyze`, `POST /api/documents/:id/decision`, `GET /api/versions/:id/file`

Every document operation is scoped to the uploader or its assigned Manager. Role checks run on the API, and file downloads use an authenticated route.
