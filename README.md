# Aurelia Ledger — Enterprise Inventory, Orders & GST Invoicing

An enterprise B2B operations suite combining **Inventory Management**, **Customer CRM**, **Orders**, **Print-Ready GST Tax Invoices**, **Form Intake & Webhook API**, and **Live Google Spreadsheet Storage** — running **100% server-side via Google Sheets API v4 (zero Apps Script required)**.

## Live Google Spreadsheets
- **Operations DB:** `Enterprise Orders, Inventory & Invoices DB` — https://docs.google.com/spreadsheets/d/1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0/edit
  - Tabs: `Inventory`, `Customers`, `Orders`, `Invoices`, `Form_Responses`, `Dashboard_Summary`
- **Login & Access DB:** `Aurelia Ledger - Login & Access DB` — https://docs.google.com/spreadsheets/d/1q7agTkoH0sIKle6StesMZneS-HB6bbgfYD-I6Jrv6oc/edit
  - Tabs: `Users`, `Login_Audit`

## Features
- **100% Server-Side Google Sheets Integration:** Zero Apps Script needed. Built-in RS256 Service Account JWT client ([src/lib/sheetsApi.js](src/lib/sheetsApi.js)) using Node.js native `crypto` & `fetch` (zero extra npm bloat), plus automatic local `gsheets` CLI fallback for local development.
- **Stateless Serverless Auth:** Salted `SHA-256` password hashing verified via `crypto.timingSafeEqual`, audit logged to `Login_Audit`, with HMAC-SHA256 signed `HttpOnly` session cookies (`al_session`) compatible with Vercel serverless functions.
- **Overview Dashboard:** Live KPI cards, SVG Inventory Valuation by Category bar chart, SVG Order Fulfillment Status donut chart, pending form alerts, and low-stock warnings.
- **Orders & GST Invoicing:** Multi-line `+ Create Order` modal that auto-decrements stock and generates print-ready GST Tax Invoice PDFs (CGST 9% + SGST 9%, discount reconciliation, INR amount-in-words).
- **Inventory & Customers:** Live SKU stock meters, margins, `+ Add SKU` / `+ Add Customer`, formula-computed Total Orders & Lifetime Value, and formula-safe phone escaping.
- **Customer Spreadsheet Mapping:** Paste any custom Operations or Login Google Sheet URL/ID in **Settings** (`Test Connection`, **`Initialize Missing Tabs`**, and `Save & Map Sheet`).
- **Form Intake & Backend Webhook API:** Built-in order intake form, CSV bulk importer, live product schema endpoint (`GET /api/forms/schema`), and external webhook (`POST /api/forms/webhook`).

## Project Structure
```text
enterprise-erp/
├── server.js                      # Thin Express entrypoint (Vercel-compatible module.exports = app)
├── src/
│   ├── config/appConfig.js        # Env overrides, read-only FS fallback, X-Spreadsheet-Id resolution
│   ├── lib/
│   │   ├── sheetsApi.js           # Zero-dependency Google Sheets API v4 REST client (Service Account JWT)
│   │   ├── gsheetsClient.js       # Unified driver (Sheets API v4 -> local gsheets CLI) + schema creator
│   │   ├── crypto.js              # Salted SHA-256, timingSafeEqual, stateless HMAC-SHA256 cookies
│   │   └── formatters.js          # Dates, numbers, formula escaping, CSV & Sheet URL parser
│   ├── services/
│   │   ├── sheetSchemaService.js  # Canonical tab headers & auto-initialization
│   │   ├── erpDataService.js      # Per-sheet cache, parsers, KPIs, atomic order builder
│   │   └── authService.js         # Stateless sessions, user reader, audit logger
│   └── routes/                    # configRoutes, authRoutes, inventoryRoutes, customerRoutes, orderRoutes, formRoutes
├── public/
│   ├── index.html                 # SPA shell (auth + 7 ERP views)
│   ├── css/{base,components,auth}.css
│   ├── js/                        # Acyclic native ES modules + views/
│   └── seed-data.js               # Static fallback snapshot (used only when server env vars aren't set)
├── .env.example                   # Required Service Account environment variables
└── docs/ARCHITECTURE.md           # Full technical architecture & API docs
```

## Deploy to Vercel (Server-Side Sheets API v4)
1. In **Google Cloud Console**, enable **Google Sheets API**, create a **Service Account**, and download its JSON key.
2. Share both Google Spreadsheets as **Editor** with the service account's `client_email`.
3. Import **`tamadakrishna/aurelia-ledger-erp`** in Vercel (leave Root Directory, Build Command, and Output Directory empty/default).
4. Add environment variables from `.env.example`:
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `GOOGLE_PRIVATE_KEY` *(or `GOOGLE_SERVICE_ACCOUNT_JSON`)*
   - `SESSION_SECRET` *(recommended)*
   - `FORM_WEBHOOK_SECRET` *(optional)*
5. Click **Deploy** — every login, customer, inventory item, order, invoice, payment, and form submission reads & writes directly from your Vercel backend to Google Sheets.

## Run Locally
```bash
npm install
# Option A: With Service Account env vars in .env
# Option B: With local authenticated gsheets CLI
npm start
# Open http://localhost:3000
```
