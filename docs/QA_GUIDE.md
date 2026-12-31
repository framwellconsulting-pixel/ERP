# QA guide

How to check a change without testing the whole ERP again. Written after the full QA of 25 Dec 2026 and updated on 27 Dec 2026 for the new roles, the third line and the other changes the owner asked for.

## 1. How to check a change

The ERP is moving to a server (`backend/`) with new screens (`frontend/`). Run these every time; together they take about two minutes.

```
npm test             all business rules, sign-in, and what each role may see or save
npm run test:web     builds the screens, then opens the real app in Chrome: every page, phone width, a save through every form
```

One part only, or with pictures: `node frontend/tests/check.mjs "" Sales`, `node frontend/tests/check.mjs C:/some/folder`.

The browser-only app (`old-app/`) stays as it is until the new one is approved. If you do change it, run `npm test` and `npm run test:browser` inside that folder.

Then test by hand **only the row you changed**:

| You changed | Also check by hand |
|---|---|
| `backend/models/`: batches, containers, receipts, QC, stock | Submit one, approve it and reject one. Compare tank level, lots and Overview before and after |
| `backend/models/corrections.js` | Take a batch and a receipt back from QC, correct them and send them again. Number, day, lots and tanks stay right |
| `backend/models/`: challans, invoices, returns, credit notes | Challan → invoice → payment → return. Then try to do each step twice |
| `backend/models/addresses.js`, customers | A customer in another state, and a different ship to. Check the GST and the printed invoice |
| `LINES` in `shared/plant.js`, products, tanks | A batch on every line, to QC and into its own tank. The three line cards on Overview |
| `backend/storage/`: saving, dates, numbers, uploads | Two people saving together; restart the server; Reset Demo DB |
| `backend/routes/`, `controllers/`, `middleware/`, `views/`: an address, sign-in, roles | Ask for it as each role, and signed out. QC must never receive a price, the Gatekeeper only those of the goods receipt, Operator never a sales figure |
| One screen in `frontend/src/pages/` | That screen as every role that can open it, on a phone width, with a double-click on each saving button |
| `frontend/src/App.jsx`, `ui.jsx` (menu, login, pop-ups) | Log in as all six roles; log out and in as someone else in the same tab |
| `frontend/src/styles.css` | `node frontend/tests/check.mjs C:/some/folder` saves a picture of every page. Print one invoice |
| A new field that affects money or stock | Blank, 0, negative, 3 decimals, a very large number |

A full QA of everything is only needed when the storage changes (for example a move to a server database) or before real go-live.

**When you find a bug:** write a failing test in `backend/tests/` first (or in `frontend/tests/check.mjs` if only the screen is wrong), fix it, and add the rule to section 2 if it is new.

## 2. Rules that must always hold

**Stock**
1. Stock goes up only when QC approves. A rejection adds nothing. A pending receipt or batch holds its tank space.
2. Raw material leaves stock when a batch is submitted; a draft changes no stock.
3. Every raw material tank level equals the sum of its lots (finished tanks have no lots). No lot or tank goes below zero, and nothing hides it by rounding up to 0.
4. A sale takes from the fullest finished tank of the line first, then from the next. Goods leave finished stock once: on the dispatched challan, or on the invoice when there is no challan.
5. Finished output cannot be more than the material that went in.
   It is always containers × capacity, added up by the server; a total sent by the browser is ignored. A bad row is refused by its number, never dropped.
6. The same material on two rows counts as one quantity. Units come from the material list (bitumen MT, water L, the rest kg).
7. Each line fills only its own kind of tank, and makes only the grades in its product list.
8. The server picks the tank for a goods receipt: the one with the most free space for that material.

**Correcting an entry that waits for QC**

- Only the Manager and the Owner, and only until QC decides. The entry becomes a draft that only they can save, submit or delete.
- Every lot and tank gets back exactly what the batch took (`drawn_qty`). If the record is unclear or the tank has no room, the edit is refused and nothing changes.
- After sending it again it has the same number, lot number, day and operator. If the material of a receipt was changed, the lot number gets the new material code. A receipt also keeps its costs and purchase order line.
- Until then it counts nowhere. Overview, the QC page and the daily report of its day say that it is being corrected.

**Sales**

9. A dispatched challan can always be invoiced, once.
10. One product has one rate per document. Every rate and quantity is above 0.
11. Bill to decides the GST: CGST and SGST inside Uttar Pradesh, IGST for every other state. Ship to never changes the tax.
    Both can be changed until the document is final. Editing a customer does not change saved documents.

**HCl, water, other billed items and trucks**

- HCl, water and the items added with "+ New item" are billed on invoices only. They move no stock, are never added to tonnes and cannot be returned; correct a wrong bill with a credit note.
- An extra bill for a truck holds only such items, no goods, and is for the customer on its challan.
- Every issued invoice is on exactly one line of the truck list, so its balances add up to the receivables. A truck is "Not billed" until the invoice for its goods is issued.
- Credit notes used on an invoice are not money received.

**Names and the plant's own data**

- The material list comes from the database (`models/materials.js`), so use `MATERIALS` and `BITUMEN` when they are needed, never at the top of a file. The sample plant has its own list.
- Real names, prices, customers and stock never go into the code, the tests or git: the repository is public. They are typed on the screens, or loaded from `private/`.
- Invoices are numbered PSBPL/26-27/06, starting again on 1 April. The home state for GST is Uttar Pradesh (`COMPANY_STATE`).

**Diesel**

- Diesel is a material like the others: order, receipt, QC, stock, and a row on a batch. It has its own tank (`diesel`).
- It is received in litres, never weighed. The database keeps thousands of litres in the columns that hold tonnes for the rest. Read them only with `ownQty`, `loadText` or `tankText` from `shared/plant.js`: litres are never shown as MT or kg, nor added to tonnes.
- It is fuel: its cost is in the batch, but it does not count in the weight used, the yield, the percentages, or the check that output is not more than input.

**Money**

12. Correcting a receipt's cost is possible until some of its lot is used; after that it is part of a batch's cost.
13. Rates and amounts are rounded to the paisa, line by line, and the total is the sum of the printed lines. Quantities have 3 decimals (1 kg).
14. No tolerance: an invoice is Paid only when the last paisa is received.
15. Purchase forms suggest the supplier's rate. The landed rate (with freight and tax) is only for costing.

**Saving**

16. A save is complete or nothing: if the browser refuses, screen and storage both stay as they were.
17. The database gives out document numbers while saving. The number on an open form is only a preview.
18. "Today" is the Indian date.

**Broken connections and backups**

- Every address that saves is wrapped in `saveOnce()` in `backend/routes/`; a test fails if a new one is not. The browser sends an id with every save. The same id again gets the first answer and saves nothing. The answer is stored in the same transaction as the entry.
- A controller inside `saveOnce()` must answer at once (no `await`). Do the waiting in a step before it, like `readDecision` in `controllers/qc.js`.
- When no answer comes, never tell the user that nothing was saved: nobody knows. Saves give up after 30 s, file uploads after 3 minutes.
- When a sign-in ends, the page stays and the sign-in lies over it. Someone else signing in gets a fresh page.
- A long form uses `useKept()`: kept on the device for 3 days, offered to the same user only, removed after saving, Cancel or logging out. New long form: add it there and to the browser check.
- Backups (`storage/backups.js`) are checked before they replace an older one. Restoring moves the old database aside, never deletes it, and is refused while the ERP runs.

**Uploaded files**

- Only photos (JPG, PNG, WebP) over 600 KB are made smaller, in the browser before sending (`frontend/src/shrinkPhoto.js`): longest side 2,560 px. PDF, Word, Excel, CSV and text files are never changed.
- The smaller copy is opened again and compared with the photo. If anything is wrong, or it saves less than a fifth, the original is sent.
- A new upload field uses `useUpload()` and `UploadNote`, with the size, the preview and "Keep original".
- A photo loses its hidden data (time, place, phone model) when it is made smaller.

**Entries that make no sense**

- `backend/tests/robust.test.mjs` sends wrong kinds of values to every field of every form. Add a new form to its list.
- `middleware/access.js` refuses a list where a number belongs, more than 200 rows, and text over 2,000 characters.
- Every figure goes through `checkNumber()` with a limit from `MAX` in `shared/plant.js`: for example ₹ 1 crore per unit, 1,000 MT on a sales line, 200 t on the weighbridge, 400 °C, pH 14. Nothing is quietly turned into 0.
- A date is at most 5 years back and 10 years ahead. Payments, returns, credit notes and issued invoices cannot be in the future. A due date is at most one year after the invoice.
- Credit notes for an invoice, with its returns, cannot add up to more than the invoice: a return is credited with what is left.
- A line without a quantity is refused by name, never dropped. An invoice number follows the financial year of the invoice date. A second bitumen such as VG30 counts as bitumen in every sum. A batch draft changed by someone else since it was opened cannot be overwritten.
- Weights, readings and the supplier always start empty. Without its own target a plant sees none.
- A receipt needs a tare weight, or the empty truck would count as material.

**Roles**

| | Pages | Prices | May also |
|---|---|---|---|
| Operator | Overview, New Production Batch, Purchases | On Purchases and the batch form. No costs on Overview and batch details, no sales figures | |
| QC | QC | None | Approve and reject |
| Gatekeeper | Goods receipt | On the goods receipt, which needs a rate | |
| Accountant | Overview, Purchases, Sales | All | Correct the cost of a receipt whose lot is unused |
| Manager, Owner | All | All | All of the above, edit entries that wait for QC, custom dashboards, daily report, Plant Setup, reset the demo |

An unknown role gets nothing. The Inventory page is built but not in the menu for now.

## 3. Mistakes that caused the bugs

- **Checking only in the form.** Put every rule in the model; the form may repeat it for a quicker message.
- **`new Date().toISOString()` for "today".** That is UTC, so yesterday until 05:30. Use `today()` and `nowStamp()`.
- **Saving without `transaction()`.** Wrap every change in it: it undoes everything on failure.
- **Hiding something only on the screen.** Anyone signed in can ask the server directly. Leave the figure out of the server's answer.
- **Trusting who the form says did it.** The server takes the name and role from the sign-in.
- **Sending a document number from the form.** Leave numbering to `nextDocNo()`.
- **Variables at the top of a page file** (open draft, chosen dashboard) stay for the next user. Put them in the address, or in `memory` from `useSession()`.
- **Enter in a long form.** It sent half-entered batches to QC and dispatched challans. The batch, receipt, challan and invoice forms have no `type="submit"` button, so only the button sends them.
- **Giving stock back from rounded figures.** Keep what was really drawn, and return that.
- **Double-clicks.** Put every save through `useAction()`; it ignores the second click.
- **Dropping a bad row silently** (`filter(qty > 0)`). Say what is wrong instead.
- **Two screens working out the same figure separately.** Calculate it once in the model (`salesSummary`, `open_value`, `readOutput`, `reorder_pct`).
- **Sample values in a form.** They get saved as real data. Start empty.
- **`Number(x) || 30`.** It also replaces a real 0. Test for blank instead.
- **Something floating over a button.** Messages at the bottom right swallowed clicks on the button under them. They now let clicks through.
- **Pop-ups staying open over another page** (Back button). Use `Modal`, which closes itself.
- **`dangerouslySetInnerHTML`.** Names and remarks could run as code. React shows text safely without it.
- **Trusting today's date in a test.** `npm test` always runs as 30 December 2026, 15:00 in India (`backend/tests/helpers/clock.mjs`), because the sample plant depends on the day and hour.
- **Changing the demo's random picks.** The order matters; run `npm test` after touching `backend/storage/demo.js`.

## 4. Known limits (not bugs to report again)

- The browser-only app keeps its data in one browser, has no real passwords, and its roles only hide pages. The server version fixes all three.
- The server version has not been put online yet: hosting, HTTPS, a backup copy outside the server and an automatic restart are still to come.
- A new server database is empty, with only VG10 bitumen, water and diesel as materials. Tanks, products and opening stock have to be entered before go-live.
- Plant Setup (Manager, Owner) adds, edits and deletes tanks, products, raw materials and suppliers. What a saved entry uses, also a draft, can be renamed but not deleted. Bitumen, water and diesel always stay. The Manager and the Owner can also add a missing name from the last choice of a dropdown; what was typed in the form stays. An item added on an invoice moves no stock, and cannot be edited or deleted yet.
- Line 3 (Polymer Bitumen) works with placeholder figures: its target, tank size, rate and recipe. The container sizes in the sample data are made up too. The owner has to give the real ones.
- Challans have no print view. Only invoices and the daily report print.
- Quotes and sales orders are gone from the screens. Their old tables and data stay in the database.
- Batches from before containers were counted show only their MT.
- While an entry is being corrected, its material and tank space are free for others, so sending it again can be refused.
- A batch that is being corrected cannot be deleted, only sent to QC again. A receipt can be deleted.
- Records saved before 25 Dec 2026 keep their old UTC times (5 h 30 min early).
- An invoice drafted earlier keeps its date when issued; a half-received purchase order cannot be closed by hand. These wait for the owner's decision.
- The daily report shows tank levels as they are now, also for an earlier day: past levels are not kept.
- HCl, water and added items are billed with 18% GST like everything else. The accountant has to confirm the rate and the HSN codes (28061000, 22019090) before go-live.
- Diesel can only be used on a batch. The log it had before is gone from the screens; its old table stays in the database.
- Entries cannot be saved without a connection; the form is kept until it is back. Small windows (payment, credit note, customer) are not kept after a refresh. A chosen QC file has to be chosen again.
- The demo makes no backups. Between two backups up to 4 hours of work can be lost if the disk fails.
- Not covered so far: browsers other than Chrome, touch dragging of dashboard cards.

## 5. Where things are

- `backend/routes/` the addresses and who may use them · `backend/controllers/` take the request and send the answer, no rules in here · `backend/models/` all rules, calculations and SQL · `backend/views/` which prices each role may see
- **A new column:** put it in `backend/storage/schema.js` and add an `addColumn` line there, so existing databases get it too
- `cloudflare/storage/` the same four files (`db.js`, `files.js`, `log.js`, `backups.js`) for Cloudflare. A function added to one in `backend/storage/` must be added there too. Its database takes at most 100 values per query and has no `BEGIN`: use `transaction()`
- `backend/storage/db.js` the only file that opens the database · `backend/storage/files.js` the only file that stores uploads · `backend/config.js` the settings
- **A new address:** model function first (with a test), then a one-line controller, then the route with one of the groups from `backend/middleware/access.js` in front
- `shared/plant.js` what server and screens both need (roles, lines, materials, container totals, tax totals, lot numbers, dates)
- `backend/models/containers.js` output rows · `corrections.js` taking entries back from QC · `addresses.js` bill to and ship to
- `frontend/src/pages/` screens · `frontend/src/session.js` which pages each role opens · `frontend/src/ui.jsx` shared pieces · `frontend/src/api.js` asking the server and saving
- `backend/tests/` server tests · `frontend/tests/check.mjs` browser check · `frontend/tests/harness.mjs` drives Chrome, with its commands explained at the top
- `old-app/` the browser-only app. `dist/` folders are built copies. Never edit them.
