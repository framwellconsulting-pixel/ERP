// The windows of Plant Setup, and the dropdown that opens one of them when a name is missing from it.
import { useState } from 'react';
import { LINES, MANAGERS, MATERIAL_STORES, TANK_TYPES, setMaterials } from '../../../shared/plant.js';
import { get, post } from '../api.js';
import { useSession } from '../session.js';
import { Field, FormModal, toast, useForm } from '../ui.jsx';

const gap = { marginTop: 12 };
const WINDOWS = { tank: TankWindow, product: ProductWindow, material: MaterialWindow, supplier: SupplierWindow };

/** The lists on the screens follow at once. */
export const refreshMaterials = async () => setMaterials((await get('/me')).materials);

/** Adds one, or edits item. onSaved gets the server's answer and the form. preset: what the page already knows, for example the line. */
export function SetupWindow({ kind, item, preset, onSaved, onClose }) {
  const Window = WINDOWS[kind];
  const save = async (form) => {
    const answer = await post(`/${kind}s`, { ...form, ...(item && { id: item.id }) });
    if (kind === 'material') await refreshMaterials();
    toast(`${form.name.trim()} saved.`, 'success');
    await onSaved(answer, form);
    onClose();
  };
  return <Window item={item} preset={preset} save={save} onClose={onClose} />;
}

const NEW = '+new';

/**
 * A dropdown of tanks, products, materials or suppliers. options: [[value, text], …]
 * Its last choice adds a missing one: refresh loads the lists of the page again, then the new one is chosen with onPick(value, form).
 * Only the Manager and the Owner can add; the others are told whom to ask. blank: the text while nothing is chosen.
 */
export function PickList({ kind, options, value, blank, preset, nameOf, refresh, onPick, ...rest }) {
  const { user } = useSession();
  const [adding, setAdding] = useState(false);
  const chosen = options.some(([v]) => String(v) === String(value));
  const pick = (e) => { if (e.target.value === NEW) setAdding(true); else onPick(e.target.value); };
  const saved = async (answer, form) => {
    await refresh();
    onPick(nameOf ? nameOf(form) : String(answer[`${kind}Id`]), form);
  };
  return (
    <>
      <select {...rest} value={chosen ? value : ''} onChange={pick}>
        {(blank || !chosen) && <option value="">{blank || `Select ${kind}`}</option>}
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        {MANAGERS.includes(user.role) ? <option value={NEW}>+ Add new {kind}…</option> : <option disabled value={NEW}>Not here? Ask the Manager to add it</option>}
      </select>
      {/* The window belongs to this dropdown, so without this its Save would also send the form around the dropdown. */}
      {adding && <div onSubmit={(e) => e.stopPropagation()}><SetupWindow kind={kind} preset={preset} onSaved={saved} onClose={() => setAdding(false)} /></div>}
    </>
  );
}

// As the server keeps a name: without spaces around it, and never two in a row.
export const cleanName = (name) => name.trim().replace(/\s+/g, ' ');

function TankWindow({ item, preset = {}, save, onClose }) {
  const { form, bind } = useForm(item
    ? { name: item.name, category: item.category, capacity: String(item.category === 'diesel' ? item.capacity_mt * 1000 : item.capacity_mt), reorderPct: String(item.reorder_pct) }
    : { name: '', category: '', capacity: '', reorderPct: '', ...preset });
  return (
    <FormModal id="tank-form" title={item ? `Edit ${item.name}` : 'New tank'} submit="Save tank" onSave={() => save(form)} onClose={onClose}>
      <Field label="Tank name" req><input type="text" id="tank-name" required autoFocus maxLength={60} {...bind('name')} /></Field>
      <div style={gap}>
        <Field label="Type" req>
          <select id="tank-type" required disabled={Boolean(item || preset.category)} {...bind('category')}><option value="">Select what it holds</option>{TANK_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </Field>
      </div>
      <div className="form-grid-2" style={gap}>
        <Field label={`Capacity (${form.category === 'diesel' ? 'litres' : 'MT'})`} req><input type="number" id="tank-capacity" required min="0" step="any" {...bind('capacity')} /></Field>
        <Field label="Low-stock level (%)" req hint="At or below this it shows as low. 0: never"><input type="number" id="tank-low" required min="0" max="100" step="any" {...bind('reorderPct')} /></Field>
      </div>
      {!item && <p className="page-subtitle" style={gap}>The tank starts empty. Its stock comes from goods receipts and batches that QC approves.</p>}
    </FormModal>
  );
}

function ProductWindow({ item, preset = {}, save, onClose }) {
  const { form, bind } = useForm(item
    ? { line: item.line, name: item.name, grade: item.grade, rate: item.rate > 0 ? String(item.rate) : '', hsn: item.hsn || '' }
    : { line: '', name: '', grade: '', rate: '', hsn: '', ...preset });
  return (
    <FormModal id="product-form" title={item ? `Edit ${item.name}` : 'New product'} submit="Save product" onSave={() => save(form)} onClose={onClose}>
      <Field label="Line" req>
        <select id="product-line" required autoFocus disabled={Boolean(preset.line)} {...bind('line')}><option value="">Select line</option>{LINES.map((l) => <option key={l.id} value={l.id}>{l.id} · {l.title}</option>)}</select>
      </Field>
      <div style={gap}><Field label="Product name" req hint="As printed on challans and invoices"><input type="text" id="product-name" required maxLength={80} {...bind('name')} /></Field></div>
      <div className="form-grid-3" style={gap}>
        <Field label="Grade" req><input type="text" id="product-grade" required maxLength={40} {...bind('grade')} /></Field>
        <Field label="Rate per MT (₹)" hint="Empty: typed on each invoice"><input type="number" id="product-rate" min="0" step="0.01" {...bind('rate')} /></Field>
        <Field label="HSN code"><input type="text" id="product-hsn" maxLength={8} placeholder="Optional" {...bind('hsn')} /></Field>
      </div>
    </FormModal>
  );
}

function MaterialWindow({ item, save, onClose }) {
  const { form, bind } = useForm({ name: item?.name || '', tank: item?.tank || '' });
  return (
    <FormModal id="material-form" title={item ? `Edit ${item.name}` : 'New raw material'} submit="Save material" onSave={() => save(form)} onClose={onClose}>
      <Field label="Material name" req><input type="text" id="material-name" required autoFocus maxLength={60} {...bind('name')} /></Field>
      <div style={gap}><Field label="Stored in" req><select id="material-tank" required {...bind('tank')}><option value="">Select where it is kept</option>{MATERIAL_STORES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field></div>
      <p className="page-subtitle" style={gap}>{item ? 'A new name also shows on the entries already saved.' : 'It is weighed in kg.'}</p>
    </FormModal>
  );
}

function SupplierWindow({ item, save, onClose }) {
  const { form, bind } = useForm({ name: item?.name || '', code: item?.code || '' });
  return (
    <FormModal id="supplier-form" title={item ? `Edit ${item.name}` : 'New supplier'} submit="Save supplier" onSave={() => save(form)} onClose={onClose}>
      <Field label="Supplier name" req><input type="text" id="supplier-name" required autoFocus maxLength={80} {...bind('name')} /></Field>
      <div style={gap}><Field label="Short name" hint="For narrow lists"><input type="text" id="supplier-code" maxLength={12} placeholder="Optional" {...bind('code')} /></Field></div>
    </FormModal>
  );
}
