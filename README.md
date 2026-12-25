# PetroChem Plant ERP

An ERP for a bitumen plant that makes bitumen emulsion (Line 1) and polymer modified bitumen, PMB (Line 2). It follows material from the supplier's truck to the customer's invoice: purchase, quality check, production, stock, dispatch and payment.

![Overview dashboard](docs/overview.png)

> **Not live yet.** The ERP is moving from a browser-only prototype to a server with real sign-ins. It works on one computer with sample data. Do not enter real business data until it has been put online with HTTPS and backups.

## What it does

| Page | What you can do |
|---|---|
| Overview Dashboard | See stock, production, dispatch, unpaid invoices, diesel and alerts. Build your own dashboards |
| New Production Batch | Record a batch on either line, with material cost taken from the oldest lots first |
| Purchases | Receive raw material, keep bills of materials, plan requirements and create purchase orders |
| QC Dashboard | Approve or reject receipts and batches, with remarks and a report file |
| Sales | Customers, quotes, subscriptions, orders, delivery challans, GST invoices, returns, payments and credit notes. HCl and water can be billed on an invoice, and Trucks lists every vehicle with its challan, invoices, paid and balance |
| Diesel | Log the litres received and used. The stock is worked out from the log |
| Daily Report | One day on one page: production, receipts, trucks, invoices, payments, diesel and tanks. Print it or save it as a PDF |

Stock goes up only after QC approves. Rejected material is never added.

## Run it

You need [Node.js](https://nodejs.org/) 22.13 or newer.

```
git clone https://github.com/framwellconsulting-pixel/ERP.git
cd ERP
npm install
npm run dev
```

This starts the backend and the frontend together. Open the `Local` address it prints (usually `http://localhost:5173`) once it says the server is ready, and choose a demo account. The password for all of them is `petro123`.

| Role | Email | Pages |
|---|---|---|
| Manager | `manager@petrochem.in` | All, including costs and sales |
| Operator | `operator@petrochem.in` | Overview (no costs or sales), New Production Batch, Purchases, Diesel |
| QC | `qc@petrochem.in` | QC Dashboard only, without prices |

The server checks these limits too: a QC sign-in is never sent a price, and an operator never a sales figure. **Reset Demo DB** (Manager only) replaces everything with fresh sample data.

### With real data

```
npm run build
npm run add-user -- "Full name" name@example.com Manager
npm start
```

This starts with an empty database in `backend/data/plant/` and no demo accounts. `add-user` prints the new password once. The settings (port, address, data folder) are listed at the top of `backend/config.js`.

## Test

| Command | What it does |
|---|---|
| `npm test` | Checks the business rules, sign-in and what each role may see |
| `npm run test:web` | Builds the screens, then checks every page and every form in Google Chrome |

If Chrome is not in its default Windows folder, set the `CHROME` environment variable to its full path.

Before changing anything, read the [QA guide](docs/QA_GUIDE.md). It lists the rules that must always hold and what to check for each kind of change.

## How it is built

React screens built with Vite, an Express server on Node.js, and an SQLite database kept in one file on the server.

```
frontend/            the screens (React + Vite)
  src/pages/         one file per screen
  src/styles.css     all styles
  tests/             checks every page and form in Chrome
backend/             the server (Express), in MVC layers
  routes/            every address, and who may use it
  controllers/       take a request, call a model, send the answer
  models/            business rules, calculations and SQL, one file per subject
  views/             what each role gets to see of an answer (no prices for QC and Operator)
  middleware/        sign-in check, roles, error messages
  storage/           the database, its tables, uploaded files and the demo data
  tests/             checks the rules, sign-in and roles
shared/              calculations the server and the screens both need (GST, dates, lot numbers)
old-app/             the earlier browser-only version
docs/                QA guide, original plan and wireframes
```

A request goes through these layers in order: route → controller → model → controller → view → answer. For example, saving a quote is `routes/sales.js` → `controllers/quotes.js` → `models/quotes.js`.

`old-app/` stays until the new version is approved. Inside that folder, `npm start` runs it (needs Python 3), `npm test` and `npm run test:browser` check it.

## Before real use

- Choose the hosting, and set up HTTPS and a daily backup kept somewhere else.
- Enter the tanks, products, suppliers, customers and opening stock.
- Decide the open points in section 4 of the [QA guide](docs/QA_GUIDE.md).
