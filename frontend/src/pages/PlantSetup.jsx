// Plant setup, for the Manager and the Owner: everything the other pages let people choose from.
import { useState } from 'react';
import { TANK_TYPES, lineName, tankText } from '../../../shared/plant.js';
import { del, useAction, useApi } from '../api.js';
import { formatINR } from '../format.js';
import { ConfirmModal, EmptyRow, Loaded, PageHeader, toast } from '../ui.jsx';
import { SetupWindow, refreshMaterials } from './setupWindows.jsx';

const typeName = (id) => TANK_TYPES.find((t) => t.id === id)?.name || '—';

export default function PlantSetup() {
  const q = useApi('/plant-setup');
  const [open, setOpen] = useState(null); // { kind, item }: no item is a new one
  const [deleting, setDeleting] = useState(null); // { kind, item }
  const [busy, run] = useAction();
  const remove = () => run(async () => {
    const { kind, item } = deleting;
    setDeleting(null);
    await del(`/${kind}s/${item.id}`);
    if (kind === 'material') await refreshMaterials();
    toast(`${item.name} deleted.`, 'success');
    q.reload();
  });
  const actions = (kind, item) => (
    <td className="row-actions">
      <button type="button" className="btn btn-outline btn-sm" aria-label={`Edit ${item.name}`} onClick={() => setOpen({ kind, item })}>Edit</button>
      <button type="button" className="btn btn-ghost btn-sm" aria-label={`Delete ${item.name}`} disabled={busy} onClick={() => setDeleting({ kind, item })}>Delete</button>
    </td>
  );
  return (
    <>
      <PageHeader title="Plant setup" subtitle="What everyone can choose from. A line can be used once it has a product and a storage tank." />
      <Loaded q={q}>
        {({ tanks, products, materials, suppliers }) => (
          <>
            <Section title="Tanks" kind="tank" onAdd={setOpen} heads={['Tank', 'Type', '#Capacity', '#In stock', '#Low-stock level', '']} empty="No tanks yet.">
              {tanks.map((t) => <tr key={t.id}><td>{t.name}</td><td>{typeName(t.category)}</td><td className="num">{tankText(t, t.capacity_mt)}</td><td className="num">{tankText(t, t.current_mt)}</td><td className="num">{t.reorder_pct}%</td>{actions('tank', t)}</tr>)}
            </Section>
            <Section title="Products" kind="product" onAdd={setOpen} heads={['Line', 'Product', 'Grade', '#Rate per MT', 'HSN code', '']} empty="No products yet.">
              {products.map((p) => <tr key={p.id}><td>{p.line} · {lineName(p.line)}</td><td>{p.name}</td><td>{p.grade}</td><td className="num">{p.rate > 0 ? formatINR(p.rate) : 'On each invoice'}</td><td>{p.hsn || '—'}</td>{actions('product', p)}</tr>)}
            </Section>
            <Section title="Raw materials" kind="material" onAdd={setOpen} heads={['Material', 'Stored in', 'Unit', '']} empty="No materials yet.">
              {materials.map((m) => <tr key={m.name}><td>{m.name}</td><td>{m.tank ? typeName(m.tank) : 'Not kept in stock'}</td><td>{m.unit}</td>{m.id ? actions('material', m) : <td className="row-actions page-subtitle">Always needed</td>}</tr>)}
            </Section>
            <Section title="Suppliers" kind="supplier" onAdd={setOpen} heads={['Supplier', 'Short name', '']} empty="No suppliers yet.">
              {suppliers.map((s) => <tr key={s.id}><td>{s.name}</td><td>{s.code}</td>{actions('supplier', s)}</tr>)}
            </Section>
          </>
        )}
      </Loaded>
      {open && <SetupWindow {...open} onSaved={q.reload} onClose={() => setOpen(null)} />}
      {deleting && <ConfirmModal title={`Delete ${deleting.item.name}?`} text="It goes from every list. If an entry already uses it, it stays." no="Keep it" yes="Delete" busy={busy} onNo={() => setDeleting(null)} onYes={remove} />}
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
