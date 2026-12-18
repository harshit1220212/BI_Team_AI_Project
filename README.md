# BI Team AI

An internal, account-based Qwen chat application. It uses the existing static chat interface with an Express API, SQL Server storage, bcrypt password hashes, and signed HttpOnly session cookies.

## SQL Server setup

The supplied `Master` reference is unclear: it may be a database or schema. SQL Server's built-in `master` database is a system database and must not hold application records. `database/schema.sql` creates a separate `BI_Team_AI` database and the `dbo.Users`, `dbo.Conversations`, and `dbo.Messages` tables. Run it in SSMS with a SQL login permitted to create databases. The runtime login needs read/write access to the new database.

Copy `.env.example` to `.env` and provide the SQL Server password, database connection details, AI API URL, and a random `JWT_SECRET` of at least 32 characters. Keep `.env` out of source control. Set `DB_NAME=BI_Team_AI`; the frontend never receives these settings. SQL encryption is enabled by default; set certificate trust according to your organization's SQL Server certificate configuration.

Run `npm run setup:db` to connect to the SQL Server `master` catalog only to create `BI_Team_AI` when it is absent, then reconnect to `BI_Team_AI`, apply the idempotent schema, and verify the expected tables, foreign keys, and indexes. The setup command never creates application tables in `master` and preserves any existing database. A successful DBeaver connection only confirms DBeaver's saved credentials; the `.env` username and password must also authenticate independently. If setup reports `ELOGIN`, update `.env` with the SQL Server credentials that work in DBeaver.

Install dependencies with `npm install`. Create the first admin by temporarily setting `INITIAL_ADMIN_USERNAME` and `INITIAL_ADMIN_PASSWORD` (12+ characters) in `.env`, then run `node database/create-admin.js`. Remove the temporary password afterwards. The script refuses to add another admin if one already exists. Admins create all later accounts from the dashboard; there is no public registration.

Run with `npm start` and open `http://localhost:3000`. The configured AI endpoint must be reachable from the server process and return `data.message.content`. The default endpoint retains the existing Ollama address `http://192.168.1.78:11434/api/chat`; adjust `AI_API_URL` to the actual configured port if needed. Browser-based access directly through `file://` is not supported; use the Express server.

## Security and behavior

- Passwords are hashed with bcrypt; the browser receives only a SameSite Strict, HttpOnly signed cookie.
- Authenticated routes re-check active status and current role in SQL Server. Conversation queries scope by the authenticated UserID. Admin data endpoints require the Admin role.
- SQL statements use typed parameters. The SQL Server password, AI URL, and JWT signing key remain server-side.
- User-created messages are saved before the AI request. Assistant responses are saved after successful completion. A failed AI call leaves the user message in that conversation.
- Theme preference is stored in browser local storage and survives logout on that browser.

## Operational notes

Use HTTPS in production (which enables secure cookies via `NODE_ENV=production`), a strong unique JWT secret, a restricted SQL login, and network rules limiting access to the AI endpoint. Configure `ALLOWED_ORIGIN` to the exact application origin when serving behind a proxy. If Node warns that TLS ServerName is an IP address, ask the SQL Server administrator for the DNS hostname on the SQL Server TLS certificate and set it as `DB_TLS_SERVER_NAME` (or use that hostname as `DB_SERVER`). Keep encryption enabled. Do not use a guessed hostname; with certificate validation enabled, it must match the certificate.
