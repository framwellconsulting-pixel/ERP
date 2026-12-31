# PetroChem Plant ERP

An ERP for a bitumen plant with three lines: bitumen emulsion (Line 1), polymer modified bitumen, PMB (Line 2) and Polymer Bitumen (Line 3). It follows material from the supplier's truck to the customer's invoice: purchase, quality check, production, stock, dispatch and payment.

![Overview dashboard](docs/overview.png)

> **Not live yet.** The ERP is moving from a browser-only prototype to a server with real sign-ins. It works on one computer with sample data. Do not enter real business data until it has been put online with HTTPS and backups.

## What it does

| Page | What you can do |
|---|---|
| Overview Dashboard | See stock, production, dispatch, unpaid invoices and alerts. Build your own dashboards |
| New Production Batch | Record a batch on any line. The output is counted in containers × capacity, and the material cost comes from the oldest lots first |
| Purchases | Receive raw material and diesel, keep bills of materials, plan requirements and create purchase orders |
| QC Dashboard | Approve or reject receipts and batches, with remarks and a report file. The Manager and the Owner can take an entry back to correct it until QC decides |
| Sales | Customers, delivery challans, GST invoices, returns, payments and credit notes. Bill to and ship to can differ. HCl, water and items you add yourself can be billed on an invoice, and Trucks lists every vehicle with its challan, invoices, paid and balance |
| Daily Report | One day on one page: production, receipts, trucks, invoices, payments and tanks. Print it or save it as a PDF |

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
| Owner | `owner@petrochem.in` | All, the same as the Manager |
| Manager / GM | `manager@petrochem.in` | All, including costs and sales |
| Accountant | `accountant@petrochem.in` | Overview, Purchases, Sales |
| Supervisor / Operator | `operator@petrochem.in` | Overview (no costs or sales), New Production Batch, Purchases |
| QC lab operator | `qc@petrochem.in` | QC Dashboard only, without prices |
| Gatekeeper / Warehouse | `gatekeeper@petrochem.in` | Goods receipt only, with its cost |

The server checks these limits too: a QC sign-in is never sent a price, a gatekeeper only the prices of the goods receipt, and an operator never a sales figure. **Reset Demo DB** (Manager and Owner) replaces everything with fresh sample data.

### With real data

```
npm run build
npm run add-user -- "Full name" name@example.com Manager
npm start
```

This starts with an empty database in `backend/data/plant/` and no demo accounts. The roles are `Owner`, `Manager`, `Accountant`, `Operator`, `QC` and `Gatekeeper`. `add-user` prints the new password once. The settings (port, address, data folder) are listed at the top of `backend/config.js`.

### Backups

With real data, the server copies the database and the QC reports when it starts and every 4 hours. The last 30 days are kept in the `backups` folder inside the data folder. Set `ERP_BACKUP_DIR` to put them on another disk. The Manager and the Owner see the time of the last backup in the menu.

| Command | What it does |
|---|---|
| `npm run backup` | Makes one now, also while the ERP is running. It is never deleted automatically |
| `npm run restore` | Lists the backups |
| `npm run restore -- erp-2026-12-30.db` | Puts that one back. Stop the ERP first. What was there before is moved to a `before-restore-…` folder |

Faults are written to `logs/errors.log` in the data folder.

## Put it online (Cloudflare)

```
npx cf auth login     # once
./deploy.sh           # in Git Bash: tests, build, deploy, then checks that the site answers
```

If a step fails, it stops and the site stays as it was. `./deploy.sh --check` does everything except putting it online. A deployment never changes the entries in the online database.

### Automatically, on every push

Cloudflare is connected to this repository. Each push to `frontend-backend` is tested there, and goes online only if the tests pass. See the builds and their output in the Cloudflare dashboard: **Workers & Pages > plant-erp**, on the **Deployments** tab.

The settings are under **Settings > Build**: build command `bash deploy.sh --check`, deploy command `bash deploy.sh --tested`, preview builds off.

The online version starts with an empty database and the six demo accounts above. `backend/scripts/load-names.js` can add a list of names (tanks, products, materials, suppliers, customers) from a file in `private/`, which git ignores. **Their password is public, so do not enter real business data there.** `cloudflare/` holds only what differs from the normal server: the database, the uploaded files and the error log. QC reports go into the private R2 bucket `plant-erp-files`. Cloudflare keeps 30 days of history of the database, but the ERP has no command yet to go back to an earlier moment. That history does not cover the files.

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
  views/             what each role gets to see of an answer (for example no prices for QC and the gate)
  middleware/        sign-in check, roles, error messages
  storage/           the database, its tables, uploaded files and the demo data
  tests/             checks the rules, sign-in and roles
cloudflare/          what is different when it runs on Cloudflare
deploy.sh            tests it and puts it on Cloudflare
shared/              calculations the server and the screens both need (roles, lines, container totals, GST, dates)
old-app/             the earlier browser-only version
docs/                QA guide, original plan and wireframes
```

A request goes through these layers in order: route → controller → model → controller → view → answer. For example, saving an invoice is `routes/sales.js` → `controllers/invoices.js` → `models/invoices.js`.

`old-app/` stays until the new version is approved. Inside that folder, `npm start` runs it (needs Python 3), `npm test` and `npm run test:browser` check it.

## Before real use

- Choose the hosting, and set up HTTPS, an automatic restart, and a copy of the backups folder somewhere else.
- Enter the tanks, products, suppliers, customers and opening stock. Tanks, products, raw materials and suppliers are added on the **Plant Setup** page.
- Replace the placeholder figures of Line 3 and the sample container sizes with the real ones.
- Decide the open points in section 4 of the [QA guide](docs/QA_GUIDE.md).
