# Aurelia Ledger — Enterprise Inventory, Orders & GST Invoicing

An enterprise B2B operations suite combining **Inventory Management**, **Customer CRM**, **Orders**, **Print-Ready GST Tax Invoices**, **Google Forms Intake**, and **Live Google Spreadsheet Storage**.

## Live Google Spreadsheet
- **Title:** `Enterprise Orders, Inventory & Invoices DB`
- **ID:** `1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0`
- **URL:** https://docs.google.com/spreadsheets/d/1gep4PM5RikG1SSsFBBeRA4TP-o-kDDYQFIklq5Yuc-0/edit
- **Tabs:** `Inventory`, `Customers`, `Orders`, `Invoices`, `Form_Responses`, `Dashboard_Summary`

## Features
- **Overview Dashboard:** Live KPI cards, SVG Inventory Valuation by Category bar chart, SVG Order Fulfillment Status donut chart, pending Google Form response alerts, and low-stock warnings.
- **Orders:** Search/filter by status & channel (`Direct` vs `Google Form`), inline status updates, and multi-line `+ Create Order` modal that auto-decrements stock and generates a linked GST Tax Invoice.
- **Inventory:** SKU catalog with category & restock filters, margin %, visual stock meters, `+ Add SKU`, and `Edit` modals.
- **Customers:** B2B directory with GSTIN, phone, city, live formula-calculated Total Orders & Lifetime Value, and order history modal.
- **Invoices:** Status tabs (`Paid`, `Partial`, `Sent`, `Overdue`), `Pay` recording, and **print-ready GST Tax Invoice PDF** with itemized lines, discount reconciliation, CGST (9%) + SGST (9%) split, and Indian Rupee amount-in-words.
- **Google Forms Hub:** Built-in intake form, CSV bulk importer, one-click Apps Script copy/download (`SetupFormsAndSync.gs`), and live Form embed support.

## Project Structure
```text
enterprise-erp/
├── server.js                      # Thin Express entrypoint (Vercel-compatible module.exports = app)
├── src/
│   ├── config/appConfig.js        # Paths & config.json loader/saver
│   ├── lib/                       # formatters, crypto (SHA-256 + cookies), gsheetsClient
│   ├── services/                  # erpDataService (cache + KPIs + orders), authService (sessions + audit)
│   └── routes/                    # configRoutes, authRoutes, inventoryRoutes, customerRoutes, orderRoutes, formRoutes
├── public/
│   ├── index.html                 # SPA shell (auth + 7 ERP views)
│   ├── css/{base,components,auth}.css
│   ├── js/                        # Native ES modules (state, utils, modal, localStore, api, router, charts, modals, auth, main)
│   │   └── views/                 # overview, orders, inventory, customers, invoices, forms, settings
│   ├── seed-data.js               # Static fallback snapshot for Vercel
│   └── *.gs                       # Downloadable Google Apps Scripts
├── google-apps-script/            # SetupFormsAndSync.gs & AuthSheetWebApp.gs
└── docs/ARCHITECTURE.md           # Detailed system architecture & API docs
```

## Deploy to Vercel
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/tamadakrishna/aurelia-ledger-erp)

1. Import **`tamadakrishna/aurelia-ledger-erp`** in Vercel with default **Root Directory**, **Build Command**, and **Output Directory** (empty) so Vercel detects `server.js` as the Express entrypoint.
2. Click **Deploy**.
3. On Vercel hosted mode, the UI runs interactively with your live spreadsheet snapshot persisted in browser `localStorage`, and Login / Create Account can connect directly to your live Google Sheet via `AuthSheetWebApp.gs`.

## Run Locally with Live Google Sheets Sync
Requires Node.js 18+ and the authenticated `gsheets` CLI:

```bash
npm install
npm start
# Open http://localhost:3000
```

## Connect a Real Google Form (60-second Apps Script setup)
1. Open your Google Sheet → **Extensions → Apps Script**.
2. Paste `google-apps-script/SetupFormsAndSync.gs` (also downloadable from the app's **Google Forms** tab).
3. Run `setupEnterpriseOrderForm()` and approve permissions.
4. Copy the generated Form URL from **Execution Log** and optionally paste it in **Settings** to embed the live form inside the app.
