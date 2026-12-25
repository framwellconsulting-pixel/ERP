# QA guide

How to check a change without testing the whole ERP again. Written after the full QA of 25 Dec 2026 (104 reports, all listed rules below come from them).

## 1. How to check a change

The ERP is moving to a server (`backend/`) with new screens (`frontend/`). Run these every time; together they take about a minute and a half.

```
npm test             all business rules, sign-in, and what each role may see or save
npm run test:web     builds the screens, then opens the real app in Chrome: every page, phone width, a save through every form
```

One part only, or with pictures: `node frontend/tests/check.mjs "" Sales`, `node frontend/tests/check.mjs C:/some/folder`.

The browser-only app (`old-app/`) stays as it is until the new one is approved. If you do change it, run `npm test` and `npm run test:browser` inside that folder.

Then test by hand **only the row you changed**:

| You changed | Also check by hand |
|---|---|
| `backend/models/`: batches, receipts, QC, stock | Submit one, approve it and reject one. Compare tank level, lots and Overview before and after |
| `backend/models/`: quotes, orders, challans, invoices, returns, credit notes | Order → challan → invoice → payment → return. Then try to do each step twice |
| `backend/storage/`: saving, dates, numbers, uploads | Two people saving together; restart the server; Reset Demo DB |
| `backend/routes/`, `controllers/`, `middleware/`, `views/`: an address, sign-in, roles | Ask for it as each role, and signed out. QC must never receive a price, Operator never a sales figure |
| One screen in `frontend/src/pages/` | That screen as every role that can open it, on a phone width, with a double-click on each saving button |
| `frontend/src/App.jsx`, `ui.jsx` (menu, login, pop-ups) | Log in as all three roles; log out and in as someone else in the same tab |
| `frontend/src/styles.css` | `node frontend/tests/check.mjs C:/some/folder` saves a picture of every page. Print one invoice |
| A new field that affects money or stock | Blank, 0, negative, 3 decimals, a very large number |

A full QA of everything is only needed when the storage changes (for example a move to a server database) or before real go-live.

**When you find a bug:** write a failing test in `backend/tests/` first (or in `frontend/tests/check.mjs` if only the screen is wrong), fix it, and add the rule to section 2 if it is new.

## 2. Rules that must always hold

**Stock**
1. Stock goes up only when QC approves. A rejection adds nothing. A pending receipt or batch holds its tank space.
2. Raw material leaves stock when a batch is submitted; a draft changes no stock.
3. Every tank level equals the sum of its lots. No lot or tank goes below zero, and nothing hides it by rounding up to 0.
4. Goods leave finished stock once: on the dispatched challan, or on the invoice when there is no challan.
5. Finished output cannot be more than the material that went in.
6. The same material on two rows counts as one quantity. Units come from the material list (bitumen MT, water L, the rest kg).

**Sales**

7. An order is shipped and billed only up to what is left on it.
8. Once goods are on a challan or invoice, the order cannot be cancelled, moved to another customer or cut below that quantity. A dispatched challan can always be invoiced.
9. A quote or order is closed only by an invoice for its own customer.
10. One product has one rate per document. Every rate and quantity is above 0.
11. "To invoice" and "on order" totals count only what is still left.

**HCl, water, trucks and diesel**

- HCl (kg) and water (L) are billed on invoices only. They move no stock, are never added to tonnes, do not count against an order and cannot be returned; correct a wrong bill with a credit note.
- An extra bill for a truck holds only HCl and water, and is for the customer on its challan.
- Every issued invoice is on exactly one line of the truck list, so its balances add up to the receivables. A truck is "Not billed" until the invoice for its goods is issued.
- Diesel stock is received less used, and may not go below zero on any day, also after an entry with an earlier date or a deletion.
- The daily report opens diesel where the day before closed. Credit notes used on an invoice are not money received.

**Money**

12. Rates and amounts are rounded to the paisa, line by line, and the total is the sum of the printed lines. Quantities have 3 decimals (1 kg).
13. No tolerance: an invoice is Paid only when the last paisa is received.
14. Purchase forms suggest the supplier's rate. The landed rate (with freight and tax) is only for costing.

**Saving**

15. A save is complete or nothing: if the browser refuses, screen and storage both stay as they were.
16. The database gives out document numbers while saving. The number on an open form is only a preview.
17. "Today" is the Indian date.

**Roles**

| | Operator | QC | Manager |
|---|---|---|---|
| Pages | Overview, New Production Batch, Purchases, Diesel | QC only | All |
| Delete a diesel entry | No | No | Yes |
| Costs on Overview, batch details, QC | No | No | Yes |
| Sales figures | No | No | Yes |

An unknown role gets nothing. The Inventory page is built but not in the menu for now.

## 3. Mistakes that caused the bugs

- **Checking only in the form.** Put every rule in the model; the form may repeat it for a quicker message.
- **`new Date().toISOString()` for "today".** That is UTC, so yesterday until 05:30. Use `today()` and `nowStamp()`.
- **Saving without `transaction()`.** Wrap every change in it: it undoes everything on failure.
- **Hiding something only on the screen.** Anyone signed in can ask the server directly. Leave the figure out of the server's answer.
- **Trusting who the form says did it.** The server takes the name and role from the sign-in.
- **Sending a document number from the form.** Leave numbering to `nextDocNo()`.
- **Variables at the top of a page file** (open draft, chosen dashboard) stay for the next user. Put them in the address, or in `memory` from `useSession()`.
- **Double-clicks.** Put every save through `useAction()`; it ignores the second click.
- **Dropping a bad row silently** (`filter(qty > 0)`). Say what is wrong instead.
- **Two screens working out the same figure separately.** Calculate it once in the model (`salesSummary`, `open_value`, `to_invoice`, `reorder_pct`).
- **Sample values in a form.** They get saved as real data. Start empty.
- **`Number(x) || 30`.** It also replaces a real 0. Test for blank instead.
- **Something floating over a button.** Messages at the bottom right swallowed clicks on the button under them. They now let clicks through.
- **Pop-ups staying open over another page** (Back button). Use `Modal`, which closes itself.
- **`dangerouslySetInnerHTML`.** Names and remarks could run as code. React shows text safely without it.
- **Changing the demo's random picks.** The order matters; run `npm test` after touching `backend/storage/demo.js`.

## 4. Known limits (not bugs to report again)

- The browser-only app keeps its data in one browser, has no real passwords, and its roles only hide pages. The server version fixes all three.
- The server version has not been put online yet: hosting, HTTPS and backups are still to come.
- A new server database is completely empty. Tanks, products and opening stock have to be entered before go-live.
- Records saved before 25 Dec 2026 keep their old UTC times (5 h 30 min early).
- An invoice drafted earlier keeps its date when issued; an expired quote can still be accepted; a half-received purchase order cannot be closed by hand. These wait for the owner's decision.
- The daily report shows tank levels as they are now, also for an earlier day: past levels are not kept.
- HCl and water are billed with 18% GST like everything else. The accountant has to confirm the rate and the HSN codes (28061000, 22019090) before go-live.
- Diesel is counted in litres only, without cost.
- Not covered so far: browsers other than Chrome, touch dragging of dashboard cards.

## 5. Where things are

- `backend/routes/` the addresses and who may use them · `backend/controllers/` take the request and send the answer, no rules in here · `backend/models/` all rules, calculations and SQL · `backend/views/` which prices each role may see
- **A new column:** put it in `backend/storage/schema.js` and add an `addColumn` line there, so existing databases get it too
- `backend/storage/db.js` the only file that opens the database · `backend/storage/files.js` the only file that stores uploads · `backend/config.js` the settings
- **A new address:** model function first (with a test), then a one-line controller, then the route with `manager`, `plantStaff`, `qcStaff` or `everyone` in front
- `shared/plant.js` what server and screens both need (tax totals, lot numbers, dates)
- `frontend/src/pages/` screens · `frontend/src/ui.jsx` shared pieces · `frontend/src/api.js` asking the server and saving
- `backend/tests/` server tests · `frontend/tests/check.mjs` browser check · `frontend/tests/harness.mjs` drives Chrome, with its commands explained at the top
- `old-app/` the browser-only app. `dist/` folders are built copies. Never edit them.
