# PetroChem Plant ERP

An ERP for a bitumen plant that makes bitumen emulsion (Line 1) and polymer modified bitumen, PMB (Line 2). It follows material from the supplier's truck to the customer's invoice: purchase, quality check, production, stock, dispatch and payment.

![Overview dashboard](docs/overview.png)

> **Not live yet.** The ERP is moving from a browser-only prototype to a server with real sign-ins. It works on one computer with sample data. Do not enter real business data until it has been put online with HTTPS and backups.

## What it does

| Page | What you can do |
|---|---|
| Overview Dashboard | See stock, production, dispatch, unpaid invoices and alerts. Build your own dashboards |
| New Production Batch | Record a batch on either line, with material cost taken from the oldest lots first |
| Purchases | Receive raw material, keep bills of materials, plan requirements and create purchase orders |
| QC Dashboard | Approve or reject receipts and batches, with remarks and a report file |
| Sales | Customers, quotes, subscriptions, orders, delivery challans, GST invoices, returns, payments and credit notes |

Stock goes up only after QC approves. Rejected material is never added.

## Run it

You need [Node.js](https://nodejs.org/) 22.13 or newer.

```
git clone https://github.com/framwellconsulting-pixel/ERP.git
cd ERP
npm install
npm run dev
```

Open the address it prints and choose a demo account. The password for all of them is `petro123`.

| Role | Email | Pages |
|---|---|---|
| Manager | `manager@petrochem.in` | All, including costs and sales |
| Operator | `operator@petrochem.in` | Overview (no costs or sales), New Production Batch, Purchases |
| QC | `qc@petrochem.in` | QC Dashboard only, without prices |

The server checks these limits too: a QC sign-in is never sent a price, and an operator never a sales figure. **Reset Demo DB** (Manager only) replaces everything with fresh sample data.

### With real data

```
npm run build:web
npm run add-user -- "Full name" name@example.com Manager
npm run serve
```

This starts with an empty database in `data/plant/` and no demo accounts. `add-user` prints the new password once. The settings (port, address, data folder) are listed at the top of `api/server.js`.

## Test

| Command | What it does |
|---|---|
| `npm run test:api` | Checks the business rules, sign-in and what each role may see |
| `npm run test:web` | Builds the screens, then checks every page and every form in Google Chrome |

If Chrome is not in its default Windows folder, set the `CHROME` environment variable to its full path.

Before changing anything, read the [QA guide](docs/QA_GUIDE.md). It lists the rules that must always hold and what to check for each kind of change.

## How it is built

React screens built with Vite, an Express server on Node.js, and an SQLite database kept in one file on the server.

```
api/              server: addresses, sign-in, database, uploaded files
api/rules/        business rules and calculations, one file per area
web/src/          screens
shared/           calculations the server and the screens both need
css/styles.css    all styles
docs/             QA guide, original plan and wireframes
```

`index.html`, `js/` and `tests/` are the earlier browser-only prototype. They stay until the new version is approved: `npm start` runs it (needs Python 3), `npm test` and `npm run test:browser` check it.

## Before real use

- Choose the hosting, and set up HTTPS and a daily backup kept somewhere else.
- Enter the tanks, products, suppliers, customers and opening stock.
- Decide the open points in section 4 of the [QA guide](docs/QA_GUIDE.md).
