<div align="center">
  <img src="client/src/assets/logo.jpg" alt="SyncScribe Logo" width="120" style="border-radius: 20px; margin-bottom: 12px;" />

  # SyncScribe

  **Real-time collaborative document workspace powered by Yjs CRDTs, WebSockets, Role-Based Access Control, and Version History.**

  [![CI](https://github.com/DivyAgarwal1/syncscribe/actions/workflows/ci.yml/badge.svg)](https://github.com/DivyAgarwal1/syncscribe/actions/workflows/ci.yml)
  [![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
  [![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
  [![Yjs](https://img.shields.io/badge/CRDT-Yjs-4f46e5)](https://yjs.dev/)

  [Live Demo](https://syncscribe-editor.onrender.com)
</div>

---

## Overview

**SyncScribe** is a full-stack collaborative text editor built for conflict-free multi-user editing. It combines **Yjs CRDTs** over authenticated WebSockets with **offline-first IndexedDB caching**, **server-side RBAC enforcement**, **version history snapshots**, and optional **Redis Pub/Sub** horizontal scaling.

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["React 19 + Quill 2 Clients"]
    A["Client A (Editor)\nY.Doc + IndexedDB"]
    B["Client B (Viewer)\nY.Doc + IndexedDB"]
  end

  subgraph Server["Node.js + Express 5 + ws"]
    AUTH["JWT Auth (httpOnly Cookie)\n& bcrypt Password Hashing"]
    API["REST API\n/api/auth · /api/docs · /snapshots"]
    WS["Yjs WSManager\nServer-Side RBAC & Rate Limiting"]
  end

  DB[("PostgreSQL / SQLite\nUsers, Docs, Permissions,\nYjs State & Snapshots")]
  REDIS[("Redis Pub/Sub\n(Multi-Instance Sync)")]

  A <-->|"HTTP + WS (JWT Cookie)"| Server
  B <-->|"HTTP + WS (Read-Only Enforced)"| Server
  API <--> DB
  WS <--> DB
  WS <-->|"REDIS_URL"| REDIS
```

---

## Key Features

- **Real-Time CRDT Collaboration:** Sub-100ms synchronization using Yjs, `y-protocols`, and `y-quill` with zero merge conflicts.
- **Secure Authentication:** Email/password auth with `bcryptjs` password hashing and `httpOnly` JWT session cookies (no credentials stored in `localStorage`).
- **Role-Based Access Control (RBAC):** Document owners can set link access (`editor`, `viewer`, or `none`) and invite collaborators by email. Viewers are enforced **server-side** on the WebSocket sync protocol—unauthorized write updates are dropped.
- **Version History & Time-Travel:** Save named snapshots of any document and restore previous versions cleanly with automatic pre-restore backups.
- **Offline Resilience:** Local `y-indexeddb` caching lets users keep editing offline and silently merges updates upon reconnection.
- **Live Presence & Room Chat:** Real-time collaborator cursors, online avatars, join/leave notifications, and a synced room chat with typing indicators.
- **Safe Import & Multi-Format Export:** Sanitized `.html` (via `DOMPurify`) and `.txt` import; one-click export to `.txt`, `.html`, `.md` (Markdown via `Turndown`), and print/PDF.
- **Horizontal Scaling & Observability:** Optional Redis Pub/Sub bridge (`REDIS_URL`) for syncing Yjs updates across multiple server instances, plus `/health` metrics, rate limiting, and graceful shutdown.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, Vite 8, Quill 2, `quill-cursors`, `highlight.js`, `DOMPurify`, `Turndown` |
| **CRDT & Sync** | Yjs, `y-protocols`, `y-websocket`, `y-indexeddb`, `y-quill` |
| **Backend** | Node.js 22+, Express 5, `ws`, `bcryptjs`, `jsonwebtoken`, `express-rate-limit` |
| **Storage & Scaling** | PostgreSQL (`pg` pool via `DATABASE_URL`) with SQLite (`node:sqlite` WAL) fallback, Redis (`ioredis`) Pub/Sub |
| **Containers & CI** | Multi-stage `Dockerfile`, `docker-compose.yml` (App + Postgres + Redis), `oxlint`, Vitest, `node:test`, GitHub Actions |

---

## API Overview

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Create account (bcrypt hash + `httpOnly` JWT cookie) |
| `POST` | `/api/auth/login` | Authenticate user and set session cookie |
| `POST` | `/api/auth/logout` | Clear session cookie |
| `GET` / `PATCH` | `/api/auth/me` | Get or update current user profile |
| `GET` / `POST` | `/api/docs` | List user's documents or create a new document |
| `GET` / `PATCH` / `DELETE` | `/api/docs/:id` | Get metadata/role, update title/sharing, or delete (owner) |
| `POST` / `DELETE` | `/api/docs/:id/permissions` | Invite/update or remove collaborators (owner) |
| `GET` / `POST` | `/api/docs/:id/snapshots` | List or create version history snapshots |
| `POST` | `/api/docs/:id/snapshots/:snapId/restore` | Restore a snapshot (with auto-backup) |
| `GET` | `/health` | Health status and active WebSocket/room metrics |

---

## Quick Start with Docker Compose (Recommended)

Run the full stack (**SyncScribe + PostgreSQL 16 + Redis 7**) with a single command:

```bash
git clone https://github.com/DivyAgarwal1/syncscribe.git
cd syncscribe
docker compose up --build
# Open http://localhost:1234
```

---

## Local Development (Without Docker)

### 1. Clone & Install
```bash
git clone https://github.com/DivyAgarwal1/syncscribe.git
cd syncscribe
npm run install-all
```

### 2. Configure Environment
Copy `.env.example` to `server/.env` and set a strong `JWT_SECRET`:
```bash
cp .env.example server/.env
```

### 3. Run in Development Mode
In two terminals:
```bash
npm run dev:server   # HTTP + WebSocket server on http://localhost:1234
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api)
```

Or build and serve everything from the single Express server:
```bash
npm run build
npm start
# Open http://localhost:1234
```

### 4. Lint & Test
```bash
npm run lint
npm test
```

---

## Deployment

SyncScribe is configured as a single-service monorepo for platforms like **Render**, **Railway**, or **Fly.io**:

1. **Build Command:** `npm run heroku-postbuild`
2. **Start Command:** `npm start`
3. **Environment Variables:**
   - `NODE_ENV=production`
   - `JWT_SECRET=<strong-random-secret>`
   - `DATABASE_URL=<postgres-connection-string>` *(recommended for production / multi-instance scaling; falls back to SQLite via `DB_PATH` if unset)*
   - `REDIS_URL=<redis-connection-string>` *(optional, for multi-instance WebSocket scaling)*
