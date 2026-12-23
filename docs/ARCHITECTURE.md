# Aurelia Ledger ERP — Architecture & Technical Documentation

**Last Updated:** 2026-12-23  
**Project Name:** Aurelia Ledger (Enterprise Inventory, Customer CRM, Orders & GST Invoicing)  
**GitHub Repository:** https://github.com/tamadakrishna/aurelia-ledger-erp (`main`)  
**Target Google Drive Parent Folder:** https://drive.google.com/drive/folders/1XkaUkCdlie6MZ4bd4r4TGJkmoBNiZWf_ (sub-folder: `Ledger`)

---

## 1. System Overview

Aurelia Ledger is a full-stack enterprise operations workbench designed for B2B inventory management, customer CRM, order fulfillment, automated CGST/SGST tax invoicing, Google Forms customer intake, and spreadsheet-backed user authentication.

The application uses a **dual-mode architecture** so the exact same modular frontend codebase (`public/index.html`, `public/css/*.css`, `public/js/**/*.js`) runs seamlessly in two deployment environments:

1. **Local / Connected Node.js Mode (`npm start`):** Thin Express entrypoint (`server.js`) mounts modular routers (`src/routes/*`) backed by services (`src/services/*`) that read and write directly to two live Google Spreadsheets via the authenticated `gsheets` CLI using serialized write locking and `HttpOnly` session cookies.
2. **Vercel Hosted Mode (`*.vercel.app`):** Static assets in `public/` are served from Vercel's CDN while `server.js` acts as a zero-config Express entrypoint (`module.exports = app`). Authentication syncs directly to the live **Login & Access DB** Google Sheet via a free **Google Apps Script Web App** (`AuthSheetWebApp.gs`). ERP views load from `public/seed-data.js` and persist mutations in `localStorage` when no backend Google Sheets credentials are attached.

---

## 2. High-Level Architecture Diagram

```mermaid
flowchart TD
    User["Operator / Customer Browser"]
    GForm["Google Form (Order & Customer Intake)"]
    Vercel["Vercel Hosting (CDN + Express server.js)"]
    Local["Local Node.js Server (server.js)"]
    AuthGAS["Google Apps Script Web App (AuthSheetWebApp.gs)"]
    FormGAS["Google Apps Script Trigger (SetupFormsAndSync.gs)"]
    ErpSheet["Google Sheet: Enterprise Orders, Inventory & Invoices DB"]
    AuthSheet["Google Sheet: Aurelia Ledger - Login & Access DB"]

    User -->|"HTTPS (UI + Auth)"| Vercel
    User -->|"http://localhost:3000"| Local
    User -->|"POST text/plain (CORS-free)"| AuthGAS
    GForm -->|"onFormSubmit trigger"| FormGAS
    FormGAS -->|"Writes Form_Responses, Customers, Inventory, Orders, Invoices"| ErpSheet
    AuthGAS -->|"Reads/Writes Users & Login_Audit"| AuthSheet
    Local -->|"gsheets CLI (serialized writes)"| ErpSheet
    Local -->|"gsheets CLI (SHA-256 auth + audit)"| AuthSheet
```

---

## 3. Data Stores (Live Google Spreadsheets)

### 3.1 Operations Database
- **Title:** `Enterprise Orders, Inventory & Invoices DB`
- **Spreadsheet ID:** `1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0`
- **URL:** https://docs.google.com/spreadsheets/d/1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0/edit

| Tab | Columns | Key Formulas & Automation |
| :--- | :--- | :--- |
| `Inventory` | `SKU`, `Product Name`, `Category`, `Unit Price (INR)`, `Cost Price (INR)`, `Stock Qty`, `Reorder Level`, `Stock Status`, `Supplier`, `Updated At` | `Stock Status` auto-computes `Out of Stock` / `Low Stock` / `In Stock` via `IF(F2<=0,...,IF(F2<=G2,...))`. Conditional formatting highlights alerts. |
| `Customers` | `Customer ID`, `Full Name`, `Company`, `Email`, `Phone`, `GSTIN`, `Billing Address`, `City`, `Total Orders`, `Lifetime Value (INR)`, `Created At` | `Total Orders` (`COUNTIF`) and `Lifetime Value` (`SUMIF`) compute dynamically from `Orders`. Phones prefixed with `'` (`safeSheetText`) to prevent formula parse errors. |
| `Orders` | `Order ID`, `Order Date`, `Customer ID`, `Customer Name`, `Items Summary`, `Subtotal (INR)`, `Tax Rate (%)`, `Discount (INR)`, `Grand Total (INR)`, `Order Status`, `Payment Status`, `Source`, `Form Response ID`, `Notes` | `Grand Total` uses `=ROUND((F2-H2)*(1+G2/100),2)`. Dropdown validations enforce valid statuses. |
| `Invoices` | `Invoice ID`, `Invoice Date`, `Due Date`, `Order ID`, `Customer ID`, `Customer Name`, `Customer Email`, `Billing Address`, `GSTIN`, `Line Items JSON`, `Subtotal (INR)`, `Tax Amount (INR)`, `Total Amount (INR)`, `Amount Paid (INR)`, `Balance Due (INR)`, `Status` | `Balance Due` (`MAX(0,ROUND(M2-N2,2))`) and date-aware `Status` (`DATEVALUE(C2)<TODAY()`) update automatically when payments are recorded. |
| `Form_Responses` | `Timestamp`, `Response ID`, `Customer Name`, `Company`, `Email`, `Phone`, `Billing Address`, `City`, `GSTIN`, `Product / SKU`, `Quantity`, `Payment Method`, `Notes`, `Sync Status` | Receives submissions from Google Forms Apps Script, in-app intake form, or CSV import. Tracks `Pending` vs `Synced (ORD-XXXX)`. |
| `Dashboard_Summary` | `Enterprise Metric`, `Value`, `Description` | Live rollup KPIs using `COUNTA`, `SUM`, `SUMPRODUCT`, and `COUNTIF`. |

### 3.2 Authentication & Access Audit Database
- **Title:** `Aurelia Ledger - Login & Access DB`
- **Spreadsheet ID:** `1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc`
- **URL:** https://docs.google.com/spreadsheets/d/1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc/edit

| Tab | Columns | Notes |
| :--- | :--- | :--- |
| `Users` | `User ID`, `Full Name`, `Email`, `Role`, `Password Hash (SHA-256)`, `Salt`, `Status`, `Created At`, `Last Login` | Zero plaintext passwords. Stores `sha256(salt:password)` hex digest compatible across Node `crypto`, browser Web Crypto, and Apps Script `Utilities.computeDigest`. Dropdown validations for `Role` and `Status`. |
| `Login_Audit` | `Timestamp`, `Event`, `User ID`, `Email`, `Role`, `Channel`, `Status` | Append-only audit log recording `Account Created`, `Sign In`, `Sign In Attempt` (`Failed`), `Blocked Suspended User`, and `Sign Out`. |

**Seeded Demo Account:** `admin@aurelialedger.in` / `Aurelia@2026` (`USR-001`, Role: `Administrator`).

---

## 4. Repository Structure (`/home/antigravity/enterprise-erp/`)

| Path | Responsibility |
| :--- | :--- |
| `server.js` | Thin Vercel-compatible Express entrypoint (directly imports `express`, mounts static `public/` and `/api` routers, SPA fallback, guards `app.listen()` with `require.main === module && !process.env.VERCEL`, exports `module.exports = app`). |
| `src/config/appConfig.js` | Shared filesystem paths (`ROOT_DIR`, `CONFIG_PATH`, `PUBLIC_DIR`, `APPS_SCRIPT_PATH`) and `loadConfig()` / `saveConfig()`. |
| `src/lib/formatters.js` | Date helpers (`todayIso`, `addDaysIso`, `nowTimestamp`), numeric coercion (`num`), formula-injection escaping (`safeSheetText`), `nextSequentialId`, and `parseCsvLine`. |
| `src/lib/crypto.js` | `SESSION_COOKIE`, salted `SHA-256` password hashing, `timingSafeHexEqual`, token generation, and `HttpOnly` cookie helpers. |
| `src/lib/gsheetsClient.js` | Serialized write queue (`runSerializedWrite`), `gsheets` CLI wrapper (`runGsheets`), `readRange`, `batchWrite`, and sectioned JSON parser (`parseReadAllJson`). |
| `src/services/erpDataService.js` | 20s read cache (`invalidateCache`), tab parsers (`Inventory`, `Customers`, `Orders`, `Invoices`, `Form_Responses`), KPI computation, `fetchAllSheetData`, and atomic `createOrderRecord`. |
| `src/services/authService.js` | In-memory session store (`createSession`, `getSessionUser`, `destroySession`), `readAuthUsers`, and `logAuthAudit`. |
| `src/routes/configRoutes.js` | `/api/health`, `/api/config`, `/api/data`, `/api/sync`, `/api/form-automation`, `/api/apps-script` (with `process.env.VERCEL` 503 guards). |
| `src/routes/authRoutes.js` | `/api/auth/{me,login,signup,logout}` (with `process.env.VERCEL` 503 guards, serialized writes, timing-safe hash checks, and audit logging). |
| `src/routes/inventoryRoutes.js` | `/api/inventory` (`POST`, `PUT /:sku`). |
| `src/routes/customerRoutes.js` | `/api/customers` (`POST`, `PUT /:id`). |
| `src/routes/orderRoutes.js` | `/api/orders` (`POST`, `PATCH /:id`), `/api/invoices/:id/payment`. |
| `src/routes/formRoutes.js` | `/api/forms/{submit,sync,import-csv}`. |
| `config.json` | Stores `spreadsheetId`, `authSpreadsheetId`, `authWebAppUrl`, company GSTIN/address, default tax rate (`18%`), currency (`INR`), and Google Form URL. |
| `vercel.json` | Zero-config Vercel Express setup with explicit `Content-Type: text/plain; charset=utf-8` headers for `.gs` script downloads. |
| `package.json` | CommonJS Node.js manifest (`"type": "commonjs"`, `"main": "server.js"`, dependency: `express`). |
| `public/index.html` | Semantic SPA shell loading modular `/css/*.css` stylesheets, classic `/seed-data.js`, and ES module `/js/main.js`. |
| `public/css/{base,components,auth}.css` | Modular Vanilla CSS design system (`base`: tokens, shell, sidebar, topbar, buttons; `components`: KPIs, tables, badges, modals, GST invoice, print styles; `auth`: split-screen login, `[hidden]` `!important` rules, operator chip). |
| `public/js/main.js` | ES module boot entrypoint registering all 7 views, binding global controls, and running `checkInitialAuth()`. |
| `public/js/{state,utils,modal,localStore,api,router,charts,modals,auth}.js` | Acyclic native ES modules for app state, INR/HTML utilities, declarative modal manager, `localStorage` fallback store, dual-mode API client, view router, SVG charts, CRUD/invoice modals, and auth controller. |
| `public/js/views/{overview,orders,inventory,customers,invoices,forms,settings}.js` | One dedicated ES module per ERP workspace view. |
| `public/seed-data.js` | Snapshot exported from the live Operations spreadsheet + config for instant rendering on static Vercel hosting. |
| `google-apps-script/SetupFormsAndSync.gs` | One-click script to generate a live Google Form linked to `Inventory` SKUs and auto-sync submissions to ERP tabs. (Mirrored at `public/SetupFormsAndSync.gs`.) |
| `google-apps-script/AuthSheetWebApp.gs` | Deployable Google Apps Script Web App (`doGet` / `doPost`) enabling live `signup`, `login`, and `logout` against `Users` and `Login_Audit` from Vercel. (Mirrored at `public/AuthSheetWebApp.gs`.) |
| `docs/ARCHITECTURE.md` | This architecture and technical reference document. |

---

## 5. Backend API Reference (`src/routes/`)

### Authentication Endpoints
- `GET /api/auth/me` — Returns current session user from `HttpOnly` cookie `al_session` (`401` if signed out; `503` on Vercel static fallback).
- `POST /api/auth/login` — Verifies salted `SHA-256` hash (`crypto.timingSafeEqual`) against `Users` tab, updates `Last Login`, logs `Login_Audit`, sets `HttpOnly` `SameSite=Lax` cookie.
- `POST /api/auth/signup` — Validates inputs, prevents duplicate emails, generates `USR-XXX` + random salt, writes row to `Users`, logs `Account Created` to `Login_Audit`, starts session.
- `POST /api/auth/logout` — Clears session cookie and logs `Sign Out` to `Login_Audit`.

### Operations Endpoints
- `GET /api/health` — Returns `{ ok: true, spreadsheetId }`.
- `GET /api/config` / `PUT /api/config` — Reads/updates company GST profile, Google Form URL, and `authWebAppUrl`.
- `GET /api/data` / `POST /api/sync` — Reads all 6 tabs (cached 20s unless forced) and computes KPI metrics (`503` on Vercel).
- `POST /api/inventory` / `PUT /api/inventory/:sku` — Add or update/restock inventory SKUs.
- `POST /api/customers` / `PUT /api/customers/:id` — Add or edit B2B customer accounts (formula-safe phone strings).
- `POST /api/orders` — Serialized workflow: creates customer if needed, decrements `Inventory` stock, appends `Orders` row with GST formula, generates linked `Invoices` row with itemized JSON.
- `PATCH /api/orders/:id` — Updates `Order Status` or `Payment Status`.
- `POST /api/invoices/:id/payment` — Records partial/full payment in `Invoices!N` and syncs linked `Orders!K` payment status.
- `POST /api/forms/submit` — Appends intake entry to `Form_Responses` (with optional immediate auto-sync).
- `POST /api/forms/sync` — Batch-processes all `Pending` rows in `Form_Responses` into `Customers`, `Inventory`, `Orders`, and `Invoices`.
- `POST /api/forms/import-csv` — Parses pasted/uploaded Google Forms CSV exports and appends rows to `Form_Responses`.
- `GET /api/form-automation` (alias `/api/apps-script`) — Serves `SetupFormsAndSync.gs` injected with the active `spreadsheetId` and `defaultTaxRate`.

---

## 6. Deployment & Operations

### GitHub & Vercel
- **Repository:** `tamadakrishna/aurelia-ledger-erp` (`main`, latest commit `4f2fa0b`)
- **Deployment Note:** Ensure Vercel is imported from **`aurelia-ledger-erp`** (hyphens, not a cloned underscore copy), with **Root Directory**, **Build Command**, and **Output Directory** left empty/default so Vercel detects `server.js` as the CommonJS Express entrypoint and serves `public/` via CDN.
- **Connecting Live Auth on Vercel:** Deploy `AuthSheetWebApp.gs` as a Google Apps Script **Web app** (`Execute as: Me`, `Who has access: Anyone`) from the `Aurelia Ledger - Login & Access DB` spreadsheet, then paste the `/exec` URL into **Configure Google Sheet Login Sync** (or bake it into `config.json` / `public/seed-data.js`).

### Local Development
```bash
npm install
npm start
# Opens at http://localhost:3000 with live gsheets CLI read/write sync
```

---

## 7. Security & Design Decisions

- **No plaintext passwords:** All passwords use per-user random salt + `SHA-256` (`sha256(salt:password)`), verified with `crypto.timingSafeEqual` on the Node.js backend.
- **Formula injection prevention:** Phone numbers and leading `+=@-` strings pass through `safeSheetText()` (prefixing `'`) before writing to Google Sheets so values like `+91 ...` never evaluate as `#ERROR!`.
- **Serialized writes:** `runSerializedWrite()` queues all mutating Google Sheets requests sequentially to prevent row-index collisions across concurrent calls.
- **XSS safety:** All rendered table/modal/invoice strings pass through `esc()` HTML escaping in `public/js/utils.js`.
- **CORS-free Apps Script calls:** `callAuthWebApp()` sends JSON payloads with `Content-Type: text/plain;charset=utf-8` to bypass CORS `OPTIONS` preflight rejections on Google Apps Script Web Apps.
