# DocMax

DocMax is a responsive, multi-tenant document review workspace with separate client and manager portals, versioned uploads, AI compliance insights, and an organization-scoped activity trail. The UI follows the attached cool-slate, white-card and soft-accent reference.

## Stack

- React, Vite, Tailwind CSS, React Router, Axios, and Lucide icons
- Express API, Prisma ORM 7 with the SQL Server driver adapter, JWT sessions, and bcrypt password hashing
- Local upload storage behind authenticated, tenant-checked download routes
- Google Gemini `gemini-2.5-flash` for PDF, DOCX, and text extraction and analysis

## Requirements

- Node.js 20 or newer
- SQL Server 2019 or newer, reachable using the `DATABASE_URL` below

## Get started

```powershell
cd outputs/docmax
npm install
Copy-Item .env.example .env
```

Edit `.env`: set a SQL Server connection string plus the matching `DB_SERVER`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` adapter settings. Set `DB_TRUST_SERVER_CERTIFICATE=true` only for a local or self-signed certificate, and set a random `JWT_SECRET` of at least 32 characters. Add a Gemini API key to enable live analysis. Then run:

```powershell
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

Open `http://localhost:5173`. The API listens on port 4000. `npm run build` creates the production frontend bundle in `dist/`; run the API with `npm start` behind your chosen static web server or reverse proxy.

## Demo sign-ins

Use the portal-specific one-click demo button, or sign in directly:

| Portal | Email | Password |
| --- | --- | --- |
| Client | `client@vit.in` | `DocMax2026!` |
| Manager | `manager@vit.in` | `manager` |

Seeded data covers all five categories, all three review states, a two-version agreement, and audit history. The seeded `.txt` documents are examples for the local workspace. Compliance scores and insights remain empty until an actual AI analysis succeeds.

For a quick local preview without SQL Server, leave `DATABASE_URL` unset and run `npm run dev`. In non-production mode the API uses a small in-memory demo workspace with the same two demo logins and sample documents. Changes in this mode reset when the API restarts. To use persistent accounts and data, configure SQL Server and follow the database setup above. Never deploy without a database URL and a private `JWT_SECRET`.

## Configuration

`.env.example` contains the template:

- `DATABASE_URL`: Prisma SQL Server connection string.
- `JWT_SECRET`: at least 32 random characters; replace the development value.
- `GEMINI_API_KEY`: optional key for Gemini analysis. Without one, AI analysis returns a clear configuration error and no sample score or invented insights are shown. A configured key uses extracted document text.
- `PORT`: API port, defaults to `4000`.
- `CLIENT_ORIGIN`: Vite origin allowed by CORS, defaults to `http://localhost:5173`.

New registrations create an organization and a client account. A manager can add client or manager accounts under Team & access. All users can update their password from Profile & security; new account passwords must be at least 10 characters.

## API overview

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET /api/documents`, `GET /api/documents/:id`, `POST /api/documents`
- `POST /api/documents/:id/versions`, `POST /api/documents/:id/analyze`, `POST /api/documents/:id/decision`
- `GET /api/versions/:id/file`
- `GET /api/settings/users`, `POST /api/settings/users` (manager only)

Every document read and mutation scopes by the signed-in user's `organizationId`. Role checks are applied at the API as well as the UI. Uploaded files are limited to 20 MB and PDF, DOCX, and TXT extensions. Downloads resolve through an authenticated route that verifies organization ownership.

## Storage and operations

The `uploads/` directory is a local adapter point for later S3 or Supabase Storage integration. Keep it on persistent storage for local deployments and behind the authenticated download route. Apply database migrations or `prisma db push` before starting the API. Rotate the demo passwords before using a deployed environment, configure TLS and a production JWT secret, and provision a managed SQL Server and durable file store for production.
