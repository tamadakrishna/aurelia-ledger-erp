# Aurelia Ledger ERP — Architecture & Technical Documentation

**Last Updated:** 2026-12-23  
**Project Name:** Aurelia Ledger (Enterprise Inventory, Customer CRM, Orders & GST Invoicing)  
**GitHub Repository:** https://github.com/tamadakrishna/aurelia-ledger-erp (`main`)  
**Google Drive Folder:** `Project / Ledger` (https://drive.google.com/drive/folders/1XkaUkCdlie6MZ4bd4r4TGJkmoBNiZWf_)

---

## 1. System Overview

Aurelia Ledger is a full-stack enterprise operations workbench running **100% server-side** with **no Google Apps Script required**. All legacy `Code.gs` / Apps Script logic (`TAB_HEADERS`, `getTab_`, `doGet`/`doPost` CRUD, SHA-256 auth, audit logging, form dropdown schema, and form submission auto-sync) has been migrated into the Node.js Express backend (`src/`).

The backend automatically selects its spreadsheet driver ([`getBackendMode`](../src/lib/gsheetsClient.js)):

1. **`sheets-api` (Production / Vercel):** Pure Node.js **Google Sheets API v4** REST client ([`src/lib/sheetsApi.js`](../src/lib/sheetsApi.js)) using built-in `crypto` (RS256 Service Account JWT signing) and `fetch` — zero extra npm dependencies. Reads all tabs in a single `values:batchGet` call and writes atomically via `values:batchUpdate` (`USER_ENTERED`).
2. **`gsheets-cli` (Local Development):** Automatic fallback when no Service Account env vars are set and `!process.env.VERCEL`, using the authenticated `gsheets` CLI.
3. **`unconfigured` (Graceful Fallback):** Only if deployed on Vercel *before* setting Service Account env vars — API routes return `503 { mode: 'unconfigured' }` and the frontend falls back to a clearly labeled `Browser Only` demo snapshot.

---

## 2. Architecture Flow

```mermaid
flowchart TD
    User["Operator / External Form"]
    Vercel["Vercel Express Backend (server.js + src/routes/*)"]
    Auth["Stateless HMAC-SHA256 HttpOnly Cookie Auth"]
    SheetsClient["Unified Driver (src/lib/gsheetsClient.js)"]
    SheetsAPI["Google Sheets API v4 (RS256 Service Account JWT)"]
    LocalCLI["Local gsheets CLI (dev fallback)"]
    ErpSheet["Google Sheet: Operations DB"]
    AuthSheet["Google Sheet: Login & Access DB"]

    User -->|"HTTPS /api/* + X-Spreadsheet-Id"| Vercel
    Vercel --> Auth
    Vercel --> SheetsClient
    SheetsClient -->|"Production / Env vars"| SheetsAPI
    SheetsClient -->|"Local dev"| LocalCLI
    SheetsAPI --> ErpSheet
    SheetsAPI --> AuthSheet
    LocalCLI --> ErpSheet
    LocalCLI --> AuthSheet
```

---

## 3. Data Stores (Live Google Spreadsheets)

- **Operations DB:** `Enterprise Orders, Inventory & Invoices DB` (`1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0`)
  - Tabs: `Inventory`, `Customers`, `Orders`, `Invoices`, `Form_Responses`, `Dashboard_Summary`
- **Login & Access DB:** `Aurelia Ledger - Login & Access DB` (`1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc`)
  - Tabs: `Users`, `Login_Audit`
- **Auto-Schema Initialization:** [`sheetSchemaService.js`](../src/services/sheetSchemaService.js) defines all canonical headers and automatically creates missing tabs/headers when mapping a new blank spreadsheet (via `POST /api/config/init-spreadsheet` or automatically on writes).

---

## 4. Backend API Reference (`src/routes/`)

### Health & Configuration (`configRoutes.js`)
- `GET /api/health` — Returns `{ ok, mode, backendConfigured, spreadsheetId, authSpreadsheetId }`.
- `GET /api/config` / `PUT /api/config` — Reads/updates company profile, tax defaults, and mapped spreadsheet URLs/IDs. Handles read-only serverless filesystems cleanly.
- `POST /api/config/test-spreadsheet` — Inspects spreadsheet title, tabs, and missing expected tabs.
- `POST /api/config/init-spreadsheet` — Creates any missing Operations or Auth tabs with canonical header rows.
- `GET /api/data` / `POST /api/sync` — Reads all 5 ERP tabs (`values:batchGet` or `read-all`), cached per `spreadsheetId` for 20s unless forced.

### Authentication (`authRoutes.js`)
- `GET /api/auth/health` — Verifies Login sheet connectivity and returns `userCount`.
- `GET /api/auth/me` — Verifies stateless HMAC-SHA256 `HttpOnly` cookie (`al_session`).
- `POST /api/auth/login` — Verifies salted `SHA-256` hash (`crypto.timingSafeEqual`), updates `Users!I`, appends `Login_Audit`, sets `HttpOnly; SameSite=Lax` (+ `Secure` on HTTPS/Vercel) cookie.
- `POST /api/auth/signup` — Prevents duplicates, writes `USR-XXX` + random salt + hash to `Users`, logs `Account Created` to `Login_Audit`.
- `POST /api/auth/logout` — Clears session cookie and logs `Sign Out` to `Login_Audit`.

### Operations ERP (`inventoryRoutes.js`, `customerRoutes.js`, `orderRoutes.js`)
- `POST /api/inventory` / `PUT /api/inventory/:sku`
- `POST /api/customers` / `PUT /api/customers/:id`
- `POST /api/orders` / `PATCH /api/orders/:id`
- `POST /api/invoices/:id/payment`

### Form Intake & Webhooks (`formRoutes.js`)
- `GET /api/forms/schema` — Live product dropdown options from `Inventory` + form field schema.
- `POST /api/forms/submit` — In-app form submission (`Form_Responses` + optional auto-sync).
- `POST /api/forms/webhook` — External webhook (accepts camelCase JSON or Google Form question titles; optional `FORM_WEBHOOK_SECRET` checked via `X-Webhook-Secret` header).
- `POST /api/forms/sync` — Batch-syncs all `Pending` rows in `Form_Responses`.
- `POST /api/forms/import-csv` — Bulk CSV importer.

---

## 5. Environment Variables (`.env.example`)
- `GOOGLE_SERVICE_ACCOUNT_EMAIL` — Service Account email (share both spreadsheets as **Editor** with this address).
- `GOOGLE_PRIVATE_KEY` — PEM private key (`\n` escapes supported).
- `GOOGLE_SERVICE_ACCOUNT_JSON` — Optional alternative raw or base64 JSON key.
- `OPERATIONS_SPREADSHEET_ID` / `AUTH_SPREADSHEET_ID` — Optional defaults overriding `config.json`.
- `SESSION_SECRET` — Recommended HMAC secret for stateless `HttpOnly` session cookies.
- `FORM_WEBHOOK_SECRET` — Optional shared secret for `POST /api/forms/webhook`.
