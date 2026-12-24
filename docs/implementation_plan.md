# Implementation Plan: PetroChem Specialities & Bitumens Pvt. Ltd. — ERP Prototype

## Goal Description
Build a clean, intuitive, tablet-friendly frontend prototype of the plant ERP for **PetroChem Specialities and Bitumens Pvt. Ltd.** based on `Bitumen Plant ERP – Wireframes.pdf`.

The prototype requires **no backend** and runs in the browser using **Plain HTML, CSS, and JavaScript** with **SQLite (`sql.js` WASM)** persisted to `localStorage`.

Based on your requirements, the application will include:
1. **Sample Login Screen**: Pre-filled demo credentials (`admin@petrochem.in` / `petro123`, plus quick-fill options for Manager & Operator personas).
2. **Unified Sidebar (Strictly 3 Screens)**:
   - **Overview Dashboard** (guided by PDF Page 2) — accessible to all roles.
   - **New Production Batch** (guided by PDF Pages 1 & 6, supporting both Line 1 Bitumen Emulsion and Line 2 PMB).
   - **Receive Raw Material (Goods Receipt)** (guided by PDF Page 5).
3. **Interactive Local SQLite Database**: Seeded with realistic bitumen plant data (tanks, raw material lots, suppliers, batches, 30-day history, and sample invoices/dispatches for dashboard KPIs). Every form submission updates the SQLite database in real time and persists to `localStorage`.

---

## Architecture & File Structure

```text
D:\ERp\ERP website\
├── index.html                    # App shell: Login view + Sidebar + Topbar + View containers
├── css/
│   └── styles.css                # Clean industrial ERP styling, responsive tablet-friendly layout
└── js/
    ├── db.js                     # sql.js WASM init, SQLite schema, seed data, localStorage sync
    ├── app.js                    # Auth session, 3-screen router, shared formatters & toast alerts
    └── views/
        ├── dashboard.js          # Overview Dashboard (KPIs, lines, inventory, 30d SVG chart, alerts, batch table)
        ├── productionBatch.js    # New Production Batch (Line 1 Emulsion & Line 2 PMB, FIFO costing, tank levels)
        └── receiveMaterial.js    # Receive Raw Material / GRN (weighbridge calc, landed cost, tank capacity preview)
```

> [!NOTE]
> **Serving locally**: Because `sql.js` loads a `.wasm` binary, opening `index.html` via a local static server (e.g. `npx serve .` or `python -m http.server 8080`) ensures smooth WASM loading without browser `file://` restrictions. We will load `sql.js` from CDN (`cdnjs.cloudflare.com`) with clear instructions.

---

## Database Schema (SQLite in `localStorage`)

`js/db.js` will initialize the following SQLite tables on first load (and persist the serialized `Uint8Array` database to `localStorage` under `petrochem_erp_db_v1` after every mutation, with a **"Reset Demo Data"** button in the header):

- **`tanks`**: `id`, `name`, `category` (`bitumen` | `chemical` | `polymer` | `finished_emulsion` | `finished_pmb`), `capacity_mt`, `current_mt`, `reorder_pct`, `unit` (`MT` | `kg` | `L`)
- **`suppliers`**: `id`, `name`, `code`
- **`raw_material_lots`**: `id`, `lot_no`, `material` (`Bitumen` | `Emulsifier` | `Acid` | `Latex` | `Polymer` | `Extender oil` | `Stabiliser`), `supplier_id`, `tank_id`, `received_qty`, `remaining_qty`, `unit`, `landed_rate`, `received_at`, `qc_status`
- **`goods_receipts`**: `id`, `grn_no`, `lot_no`, `material`, `supplier_id`, `challan_no`, `vehicle_no`, `challan_qty_mt`, `gross_kg`, `tare_kg`, `net_mt`, `rate`, `freight`, `non_claimable_tax`, `landed_cost_per_unit`, `grade_viscosity`, `temp_c`, `test_cert_name`, `qc_result`, `tank_id`, `remarks`, `status` (`Draft` | `Confirmed`), `created_at`
- **`production_batches`**: `id`, `batch_no`, `line` (`Line 1` | `Line 2`), `grade`, `output_tank_id`, `bitumen_tank_id`, `bitumen_qty_mt`, `bitumen_temp_c`, `soap_ph`, `blending_temp_c`, `mixing_time_min`, `finished_qty_mt`, `start_time`, `end_time`, `qc_status` (`Pass` | `Fail` | `Pending`), `total_raw_cost`, `cost_per_mt`, `yield_pct`, `operator_name`, `remarks`, `status` (`Draft` | `Done` | `In progress` | `QC fail`), `created_at`
- **`batch_materials`**: `id`, `batch_id`, `material`, `lot_no`, `qty`, `unit`, `rate`, `cost`
- **`daily_metrics`**: `date`, `production_mt`, `bitumen_consumed_mt` (30 rows for the 30-day trend chart)
- **`summary_stats`**: Sample dispatch & unpaid invoice figures (`dispatched_today_mt`, `dispatched_trucks`, `unpaid_invoices_lakhs`, `overdue_invoices_count`) so the Manager Overview Dashboard KPIs are complete without needing separate Dispatch/Billing pages.

---

## Proposed Changes by Component

### 1. App Shell & Sample Login (`index.html`, `css/styles.css`, `js/app.js`)
- **Login Screen**:
  - Branded card for **PetroChem Specialities & Bitumens Pvt. Ltd.** (`Plant ERP`).
  - Pre-filled sample email (`operator@petrochem.in`) and password (`petro123`), plus one-click role preset buttons (`Manager Demo` / `Operator Demo`) that update the displayed user badge in the top bar.
  - Simple client-side validation + session persistence in `localStorage`.
- **Main Layout**:
  - Left sidebar with strictly the 3 requested items:
    1. `Overview Dashboard`
    2. `New Production Batch`
    3. `Receive Raw Material`
  - Top header showing: `[LOGO] PetroChem ERP`, current Shift (`Shift: A (6am–2pm)`), logged-in User & Role, Plant (`Plant 1`), `Reset Demo DB` button, and `Log out` button.
  - Clean, high-legibility industrial UI: crisp borders, clear status pills (`Done`, `In progress`, `QC fail`, `LOW`), tablet-friendly input sizing (`min-height: 40px`).

---

### 2. Overview Dashboard (`js/views/dashboard.js` — PDF Page 2)
- **Header Controls**: Live `updated [hh:mm:ss]` timestamp + `Date range` selector (`Today` / `Last 7 days` / `Last 30 days`).
- **4 KPI Cards**:
  1. `Bitumen in stock` (`[XXX] MT` + `≈ [n] days of production` computed from live tank levels & avg daily consumption).
  2. `Produced today (Emulsion / PMB)` (`[X] / [Y] MT` vs target).
  3. `Dispatched today` (`[XXX] MT` & `[n] trucks`).
  4. `Unpaid invoices` (`₹ [X.X] L` & `[n] overdue`).
- **2 Production Line Cards**:
  - `Line 1 · Bitumen Emulsion` (`Running` / `Idle` badge, Current batch, Output today / target, Avg yield %, Batches · QC fails, Avg cost / MT).
  - `Line 2 · PMB` (same structure).
- **3-Column Middle Section**:
  - **Live inventory (raw + finished)**: Progress bars for Bitumen, Emulsifier, Polymer (SBS), Emulsion (finished), PMB (finished), Acid/latex/other chemicals, highlighting items below reorder level.
  - **Production & consumption – last 30 days**: Clean inline SVG dual-line chart (`Solid = production`, `Dashed = bitumen consumed`).
  - **Alerts**: Dynamic alerts generated from live SQLite state (e.g., low-stock tanks/stores, QC fail / yield variance batches, overdue invoices).
- **Batch Tracking Table**:
  - Columns: `Batch`, `Line · Grade`, `Bitumen used`, `Additives`, `Output`, `Yield`, `Raw mat. cost`, `₹ / MT`, `Operator`, `Status`.
  - Clicking any row opens a lightweight **Batch Detail / Cost Sheet Modal** showing the raw material lots consumed and cost breakdown.

---

### 3. New Production Batch (`js/views/productionBatch.js` — PDF Pages 1 & 6)
- **Line Switcher Tabs**: `Line 1 · Bitumen Emulsion` | `Line 2 · PMB`.
- **Dynamic Form Sections**:
  - **1. Batch details**: Auto-generated Batch No. (`B-2026-001246`), Grade selector (`RS / MS / SS` for Line 1; `PMB 40 / 70 / 120` for Line 2), Output tank selector.
  - **2. Raw material used**: Bitumen source tank selector, Bitumen qty (MT), Bitumen temp (°C). Line 1 adds `Soap solution pH`; Line 2 adds `Blending temp (°C)` and `Mixing time (min)`.
  - **3. Chemicals / Polymer & additives**: Editable table pre-populated per line (`Water, Emulsifier, Acid (HCl), Latex (optional)` for Line 1; `Polymer (SBS), Extender oil (optional), Stabiliser` for Line 2) + `[+ Add chemical / additive]` button. Automatically picks the oldest available lot (FIFO) from `raw_material_lots` and calculates `Rate (₹)`, `Cost (₹)`, and auto `Bitumen %` / `Polymer %`.
  - **4. Output**: Finished qty (MT), Start / End time, QC (`Pass / Fail / Pending`), Remarks.
- **Right-Side Live Panels**:
  - **Live tank levels**: Progress bars for Bitumen tanks, Chemical/Polymer store, and Emulsion/PMB storage tanks.
  - **Batch cost (auto)**: Live breakdown of Bitumen ₹, Chemicals/Additives ₹, Total raw material ₹, Cost per MT output ₹.
  - **My last entries**: Recent batches list; clicking a `Draft` loads it into the form for completion.
- **Actions**: `Save draft` and `Submit batch` (validates inputs, deducts raw material stock & FIFO lots, adds finished output to output tank, saves batch to SQLite + `localStorage`).

---

### 4. Receive Raw Material — Goods Receipt (`js/views/receiveMaterial.js` — PDF Page 5)
- **4-Step Progress Indicator**: `1. Truck arrives · enter challan` → `2. Weigh in / out` → `3. Quality check · unload to tank` → `4. Confirm · stock updated`.
- **Form Sections**:
  - **Receipt details**: Auto GRN No. (`GRN-2026-000413`), Auto Lot No. (`LOT-BIT-XXXX`), Auto Date/time, Material selector (`Bitumen`, `Emulsifier`, `Acid`, `Latex`, `Polymer`, `Stabiliser`), Supplier dropdown, Challan/invoice no., Vehicle no.
  - **Quantity**: Qty as per challan (MT), Gross weight (kg), Tare weight (kg), auto-calculated `Net received (MT)` and automatic shortage/excess % warning if variance > 2%.
  - **Cost**: Rate (`₹ per MT / kg`), Freight & other charges (`₹`), Non-claimable tax (`₹`), auto-calculated `Landed cost per unit`.
  - **Quality & storage**: Grade / viscosity, Temperature (°C), Test certificate upload (stores filename in prototype), QC result (`Accepted / Rejected / Hold`), Unload into tank selector, Remarks.
- **Right-Side Live Panels**:
  - **Stock preview (before you confirm)**: Visualizes selected tank's current % vs projected % after receipt, shows capacity & free space (MT), and warns if the load exceeds free space.
  - **What happens on confirm**: Clear summary checklist.
  - **Recent receipts**: Last GRNs with material, qty, and QC status.
- **Actions**: `Save draft` and `Confirm receipt & update stock` (creates lot in `raw_material_lots`, updates tank level if QC = Accepted, persists to SQLite + `localStorage`).

---

## Verification Plan

### Automated / Local Server Check
1. Start a local static HTTP server in `D:\ERp\ERP website` (e.g. `python -m http.server 8080` or `npx serve .`).
2. Verify no console errors, `sql.js` WASM loads cleanly, and `localStorage` key `petrochem_erp_db_v1` is created.

### Manual Browser Verification
Using the browser / manual walkthrough:
1. **Login Flow**: Verify sample login screen displays pre-filled credentials, logs in cleanly, and persists session on page reload.
2. **Overview Dashboard**: Verify all 4 KPI cards, both production line cards, live inventory bars, 30-day SVG chart, alerts, and clickable batch tracking rows render accurately.
3. **Receive Raw Material Flow**: Create and confirm a Bitumen GRN; verify net weight & landed cost auto-calculate, tank preview updates, and confirming increases the tank level on both the Batch screen and Overview Dashboard (and persists across browser refresh).
4. **New Production Batch Flow**:
   - Switch between `Line 1 · Bitumen Emulsion` and `Line 2 · PMB` and verify line-specific fields change.
   - Enter quantities, verify FIFO lot rates & batch cost auto-calculate, submit batch, and verify raw tank decreases, finished tank increases, and the new batch appears at the top of the Overview Dashboard's Batch Tracking table.
5. **Reset Demo Data**: Click `Reset Demo DB` and verify the database restores to its initial seeded state.
