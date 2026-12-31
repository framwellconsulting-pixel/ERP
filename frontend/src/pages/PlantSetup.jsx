// Plant setup, for the Manager and the Owner: everything the other pages let people choose from.
import { useState } from 'react';
import { LINES, MATERIAL_STORES, TANK_TYPES, lineName, setMaterials, tankText } from '../../../shared/plant.js';
import { get, post, useApi } from '../api.js';
import { formatINR } from '../format.js';
import { EmptyRow, Field, FormModal, Loaded, PageHeader, toast, useForm } from '../ui.jsx';

const gap = { marginTop: 12 };
const typeName = (id) => TANK_TYPES.find((t) => t.id === id)?.name || '—';
const WINDOWS = { tank: TankWindow, product: ProductWindow, material: MaterialWindow, supplier: SupplierWindow };

export default function PlantSetup() {
  const q = useApi('/plant-setup');
  const [open, setOpen] = useState(null); // { kind, item }: no item is a new one
  const close = () => setOpen(null);
  const save = async (kind, form) => {
    await post(`/${kind}s`, { ...form, ...(open.item && { id: open.item.id }) });
    if (kind === 'material') setMaterials((await get('/me')).materials);
    close();
    toast(`${form.name.trim()} saved.`, 'success');
    q.reload();
  };
  const edit = (kind, item) => <button type="button" className="btn btn-outline btn-sm" data-edit={kind} aria-label={`Edit ${item.name}`} onClick={() => setOpen({ kind, item })}>Edit</button>;
  const Window = open && WINDOWS[open.kind];
  return (
    <>
      <PageHeader title="Plant setup" subtitle="What everyone can choose from. A line can be used once it has a product and a storage tank." />
      <Loaded q={q}>
        {({ tanks, products, materials, suppliers }) => (
          <>
            <Section title="Tanks" kind="tank" onAdd={setOpen} heads={['Tank', 'Type', '#Capacity', '#In stock', '#Low-stock level', '']} empty="No tanks yet.">
              {tanks.map((t) => <tr key={t.id}><td>{t.name}</td><td>{typeName(t.category)}</td><td className="num">{tankText(t, t.capacity_mt)}</td><td className="num">{tankText(t, t.current_mt)}</td><td className="num">{t.reorder_pct}%</td><td className="num">{edit('tank', t)}</td></tr>)}
            </Section>
            <Section title="Products" kind="product" onAdd={setOpen} heads={['Line', 'Product', 'Grade', '#Rate per MT', 'HSN code', '']} empty="No products yet.">
              {products.map((p) => <tr key={p.id}><td>{p.line} · {lineName(p.line)}</td><td>{p.name}</td><td>{p.grade}</td><td className="num">{p.rate > 0 ? formatINR(p.rate) : 'On each invoice'}</td><td>{p.hsn || '—'}</td><td className="num">{edit('product', p)}</td></tr>)}
            </Section>
            <Section title="Raw materials" kind="material" onAdd={setOpen} heads={['Material', 'Stored in', 'Unit']} empty="No materials yet.">
              {materials.map((m) => <tr key={m.name}><td>{m.name}</td><td>{m.tank ? typeName(m.tank) : 'Not kept in stock'}</td><td>{m.unit}</td></tr>)}
            </Section>
            <Section title="Suppliers" kind="supplier" onAdd={setOpen} heads={['Supplier', 'Short name']} empty="No suppliers yet.">
              {suppliers.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.code}</td></tr>)}
            </Section>
          </>
        )}
      </Loaded>
      {open && <Window item={open.item} save={save} onClose={close} />}
    </>
  );
}

/** A heading that starts with # is above figures. */
const Section = ({ title, kind, onAdd, heads, empty, children }) => (
  <div className="card" style={{ marginBottom: 16 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
      <h3 className="card-title" style={{ margin: 0 }}>{title}</h3>
      <button type="button" className="btn btn-primary btn-sm" id={`add-${kind}`} onClick={() => onAdd({ kind })}>+ Add {kind}</button>
    </div>
    <div className="table-wrap">
      <table id={`setup-${kind}s`}>
        <thead><tr>{heads.map((h) => <th key={h} className={h.startsWith('#') ? 'num' : undefined}>{h.replace('#', '')}</th>)}</tr></thead>
        <tbody>{children}{!children.length && <EmptyRow span={heads.length}>{empty}</EmptyRow>}</tbody>
      </table>
    </div>
  </div>
);

function TankWindow({ item, save, onClose }) {
  const { form, bind } = useForm(item
    ? { name: item.name, category: item.category, capacity: String(item.category === 'diesel' ? item.capacity_mt * 1000 : item.capacity_mt), reorderPct: String(item.reorder_pct) }
    : { name: '', category: '', capacity: '', reorderPct: '' });
  return (
    <FormModal id="tank-form" title={item ? `Edit ${item.name}` : 'New tank'} submit="Save tank" onSave={() => save('tank', form)} onClose={onClose}>
      <Field label="Tank name" req><input type="text" id="tank-name" required autoFocus maxLength={60} {...bind('name')} /></Field>
      <div style={gap}>
        <Field label="Type" req>
          <select id="tank-type" required disabled={Boolean(item)} {...bind('category')}><option value="">Select what it holds</option>{TANK_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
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

function ProductWindow({ item, save, onClose }) {
  const { form, bind } = useForm(item
    ? { line: item.line, name: item.name, grade: item.grade, rate: item.rate > 0 ? String(item.rate) : '', hsn: item.hsn || '' }
    : { line: '', name: '', grade: '', rate: '', hsn: '' });
  return (
    <FormModal id="product-form" title={item ? `Edit ${item.name}` : 'New product'} submit="Save product" onSave={() => save('product', form)} onClose={onClose}>
      <Field label="Line" req>
        <select id="product-line" required autoFocus {...bind('line')}><option value="">Select line</option>{LINES.map((l) => <option key={l.id} value={l.id}>{l.id} · {l.title}</option>)}</select>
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

function MaterialWindow({ save, onClose }) {
  const { form, bind } = useForm({ name: '', tank: MATERIAL_STORES[0].id });
  return (
    <FormModal id="material-form" title="New raw material" submit="Save material" onSave={() => save('material', form)} onClose={onClose}>
      <Field label="Material name" req><input type="text" id="material-name" required autoFocus maxLength={60} {...bind('name')} /></Field>
      <div style={gap}><Field label="Stored in" req><select id="material-tank" {...bind('tank')}>{MATERIAL_STORES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field></div>
      <p className="page-subtitle" style={gap}>It is weighed in kg. The name cannot be changed later.</p>
    </FormModal>
  );
}

function SupplierWindow({ save, onClose }) {
  const { form, bind } = useForm({ name: '', code: '' });
  return (
    <FormModal id="supplier-form" title="New supplier" submit="Save supplier" onSave={() => save('supplier', form)} onClose={onClose}>
      <Field label="Supplier name" req><input type="text" id="supplier-name" required autoFocus maxLength={80} {...bind('name')} /></Field>
      <div style={gap}><Field label="Short name" hint="For narrow lists"><input type="text" id="supplier-code" maxLength={12} placeholder="Optional" {...bind('code')} /></Field></div>
    </FormModal>
  );
}
