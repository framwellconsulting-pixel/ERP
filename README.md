# PetroChem Plant ERP

A browser-based ERP prototype for a bitumen plant that makes bitumen emulsion (Line 1) and polymer modified bitumen, PMB (Line 2). It follows material from the supplier's truck to the customer's invoice: purchase, quality check, production, stock, dispatch and payment.

![Overview dashboard](docs/overview.png)

> **Prototype.** All data is sample data and is saved only in the browser you use. The logins are for demonstration and are not secure. Do not enter real business data.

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

You need [Python 3](https://www.python.org/) to serve the files, and internet access, because the database engine (sql.js) loads from a CDN.

```
git clone https://github.com/framwellconsulting-pixel/ERP.git
cd ERP
python -m http.server 8080
```

Open http://localhost:8080 and choose a demo account. The password for all of them is `petro123`.

| Role | Email | Pages |
|---|---|---|
| Manager | `manager@petrochem.in` | All, including costs and sales |
| Operator | `operator@petrochem.in` | Overview (no costs or sales), New Production Batch, Purchases |
| QC | `qc@petrochem.in` | QC Dashboard only, without prices |

**Reset Demo DB** at the top of the page (Manager and Operator) replaces everything with fresh sample data.

## Test and build

These need [Node.js](https://nodejs.org/) 22.5 or newer. There are no packages to install.

| Command | What it does |
|---|---|
| `npm test` | Checks the business rules |
| `npm run test:browser` | Builds the app, then checks every page and the daily forms in Google Chrome |
| `npm run build` | Copies the files to publish into `dist/` |

If Chrome is not in its default Windows folder, set the `CHROME` environment variable to its full path.

Before changing anything, read the [QA guide](docs/QA_GUIDE.md). It lists the rules that must always hold and what to check for each kind of change.

## How it is built

Plain HTML, CSS and JavaScript, with no framework and no server. The data is an SQLite database running in the browser (sql.js) and saved in its local storage.

```
index.html        page layout, login and menu
css/styles.css    all styles
js/db.js          database, business rules and calculations
js/app.js         login, roles and navigation
js/views/         one file per screen
tests/            automated tests
docs/             QA guide, original plan and wireframes
```

## Before real use

- Move the data to a server database, so all staff share the same records and backups are possible.
- Add real accounts and passwords, and check permissions on the server.
- Decide the open points in section 4 of the [QA guide](docs/QA_GUIDE.md).
