# QA guide

How to check a change without testing the whole ERP again. Written after the full QA of 25 Dec 2026 (104 reports, all listed rules below come from them).

## 1. How to check a change

Run these every time. Together they take about a minute.

```
npm test                 all business rules
npm run test:browser     builds dist/, then opens the real app in Chrome: every page, phone width, the daily forms
```

Then test by hand **only the row you changed**:

| You changed | Also check by hand |
|---|---|
| `js/db.js`: batches, receipts, QC | Submit one, approve it and reject one. Compare tank level, lots and Overview before and after |
| `js/db.js`: sales | Order → challan → invoice → payment → return. Then try to do each step twice |
| `js/db.js`: saving, dates, numbers, demo data | Two tabs open together; Reset Demo DB; reload the page |
| One screen in `js/views/` | That screen as every role that can open it, on a phone width, with a double-click on each saving button |
| `js/app.js` (roles, login, pop-ups) | Log in as all three roles; log out and in as someone else in the same tab |
| `css/styles.css` | `node tests/browser/check.mjs C:/some/folder` saves a picture of every page |
| A new field that affects money or stock | Blank, 0, negative, 3 decimals, a very large number |

A full QA of everything is only needed when the storage changes (for example a move to a server database) or before real go-live.

**When you find a bug:** write a failing test in `tests/rules.test.mjs` first, fix it, and add the rule to section 2 if it is new.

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
| Pages | Overview, New Production Batch, Purchases | QC only | All |
| Costs on Overview, batch details, QC | No | No | Yes |
| Sales figures | No | No | Yes |

An unknown role gets nothing. The Inventory page is built but not in the menu for now.

## 3. Mistakes that caused the bugs

- **Checking only in the form.** Put every rule in `js/db.js`; the form may repeat it for a quicker message.
- **`new Date().toISOString()` for "today".** That is UTC, so yesterday until 05:30. Use `DB.today()` and `DB.nowStamp()`.
- **Calling `localStorage.setItem` or `BEGIN` directly.** Wrap every change in `transaction()`: it reads the newest copy, saves, and undoes everything on failure.
- **Sending a document number from the form.** Leave numbering to `nextDocNo()`.
- **Variables at the top of a view file** (open draft, chosen dashboard) stay for the next user. Clear them with `App.sessionResets.push(...)`.
- **Double-clicks.** `.btn-primary`, `.btn-danger`, submit and table-row buttons are protected in `app.js`. Add `data-once` to any other button that saves.
- **Dropping a bad row silently** (`filter(qty > 0)`). Say what is wrong instead.
- **Two screens working out the same figure separately.** Calculate it once in `db.js` (`salesSummary`, `open_value`, `to_invoice`, `reorder_pct`).
- **Sample values in a form.** They get saved as real data. Start empty.
- **`Number(x) || 30`.** It also replaces a real 0. Test for blank instead.
- **Putting text in a page without `App.esc()`.** Names and remarks could run as code.
- **Changing the demo's random picks.** The order matters; run `tests/demo.test.mjs` after touching `simulatePlant`.

## 4. Known limits (not bugs to report again)

- Data is stored in one browser on one computer. There are no real passwords, and roles only hide pages. A real go-live needs a server.
- Two tabs saving in the very same instant can still lose one save.
- Records saved before 25 Dec 2026 keep their old UTC times (5 h 30 min early).
- An invoice drafted earlier keeps its date when issued; an expired quote can still be accepted; a half-received purchase order cannot be closed by hand. These wait for the owner's decision.
- Not covered so far: paper printing, browsers other than Chrome, touch dragging of dashboard cards.

## 5. Where things are

- `js/db.js` all rules and calculations · `js/app.js` login, roles, pop-ups · `js/views/` screens
- `tests/rules.test.mjs` one test per important bug found · `tests/browser/harness.mjs` drives Chrome, with its commands explained at the top
- `dist/` is a copy made by `npm run build`. Never edit it.
