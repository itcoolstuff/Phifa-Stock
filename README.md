# PHIFA – Internal Stock Management Application

Centralized local-network (LAN) stock management web application for PHIFA, built for small teams (up to 5 concurrent workstations) using a single centralized SQLite database, server-side RBAC enforcement, transactional stock operations, partial purchase order receptions, Excel/PDF exports, and database backup/restore.

## Project Structure

- `server.ts` — Centralized Express + Vite server listening on `0.0.0.0:3000`
- `src/shared/types.ts` — Shared TypeScript domain models, roles, and permissions
- `src/server/db.ts` — Centralized SQLite (`node:sqlite`) schema, WAL concurrency, `BEGIN IMMEDIATE` transaction wrapper, and online backup API (isolated for future PostgreSQL migration)
- `src/server/auth.ts` — `scrypt` password hashing, server-side session verification, protected Super User IT initialization, and RBAC middleware
- `src/server/notifications.ts` — Deduplicated stock threshold and PO delivery alert sync engine
- `src/server/exports.ts` — Excel (`.xlsx` via ExcelJS) and PDF (`.pdf` via PDFKit) generators for Reports A–H, Stock Issue / Sales Slips, and Reception Documents
- `src/server/routes.ts` — Backend REST API endpoints
- `src/server/sampleData.ts` — Optional clearly-marked `[SAMPLE]` test data loader/cleaner
- `src/pages/*` — Modular frontend pages (Dashboard, Products, Stock Movements & Issue Slips, Purchase Orders, Receptions, Reports & Analytics, Notifications, Users & Permissions, Settings & Backups)

## Installation & Startup (Central LAN Host)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Build production frontend assets:
   ```bash
   npm run build
   ```
3. Start the centralized server:
   ```bash
   NODE_ENV=production npm start
   ```
   Or in development mode:
   ```bash
   npm run dev
   ```
4. Access from the host machine at `http://localhost:3000`, and from other PHIFA workstations on the same LAN at `http://<HOST-LOCAL-IP>:3000`. Ensure Windows/Linux firewall allows inbound TCP traffic on port `3000` on the local network.

## First-Run Super User IT Setup

On initial launch (if `SUPER_USER_IT_PASSWORD` is not set in environment variables), open the application in a browser to initialize the protected **SUPER USER IT** administrator account. Once initialized, the Super User IT can create additional user accounts (`Stock Manager`, `Stock Assistant`, `Viewer / Auditor`), configure permissions, customize company details, and manage backups.
