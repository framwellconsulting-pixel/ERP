/*
 * Sales. Quotes become orders or invoices; orders are shipped on delivery challans or invoiced directly; invoices are
 * paid, returned against and credited. Stock moves when a challan is dispatched or an invoice without a challan is issued.
 *   salesLists.jsx    the list behind each tab
 *   salesWindows.jsx  the pop-up windows
 *   SalesForm.jsx     the full-page form for quotes, orders, challans and invoices
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useApi } from '../api.js';
import { Loaded, PageHeader, toast } from '../ui.jsx';
import SalesForm from './SalesForm.jsx';
import { Challans, Credits, Customers, Invoices, Orders, Payments, Quotes, Returns, Subscriptions, Trucks } from './salesLists.jsx';
import { CreditNoteWindow, CustomerWindow, InvoiceWindow, ReceivePaymentWindow, SalesReturnWindow, SubscriptionWindow } from './salesWindows.jsx';
import { hasGoods, isOpenInvoice } from './salesParts.jsx';

// "New" opens a form page, or a window when add is given.
const TABS = {
  customers: { label: 'Customers', newLabel: '+ New customer', List: Customers, add: (s) => <CustomerWindow s={s} onSaved={() => s.done('Customer saved.')} /> },
  quotes: { label: 'Quotes', newLabel: '+ New quote', List: Quotes },
  subscriptions: { label: 'Subscriptions', newLabel: '+ New subscription', List: Subscriptions, add: (s) => <SubscriptionWindow s={s} /> },
  orders: { label: 'Sales Orders', newLabel: '+ New sales order', List: Orders },
  challans: { label: 'Delivery Challans', newLabel: '+ New delivery challan', List: Challans },
  invoices: { label: 'Invoices', newLabel: '+ New invoice', List: Invoices },
  trucks: { label: 'Trucks', newLabel: '+ New delivery challan', List: Trucks, newTab: 'challans' },
  returns: {
    label: 'Sales Returns', newLabel: '+ New sales return', List: Returns, add: (s) => <SalesReturnWindow s={s} />,
    missing: (ctx) => !ctx.invoices.some(hasGoods) && 'There are no issued invoices to return goods against.'
  },
  payments: {
    label: 'Payments Received', newLabel: '+ Record payment', List: Payments, add: (s) => <ReceivePaymentWindow s={s} />,
    missing: (ctx) => !ctx.invoices.some(isOpenInvoice) && 'There are no open invoices to collect against.'
  },
  credits: { label: 'Credit Notes', newLabel: '+ New credit note', List: Credits, add: (s) => <CreditNoteWindow s={s} /> }
};
// Four plain tabs and three with a menu.
const BAR = [
  ['Customers', ['customers']], ['Quotes', ['quotes']], ['Subscriptions', ['subscriptions']],
  ['Sales Orders', ['orders', 'challans']], ['Trucks', ['trucks']], ['Invoices', ['invoices', 'returns']], ['Payments', ['payments', 'credits']]
];

export default function Sales() {
  const { pathname, search } = useLocation();
  return (
    <Routes>
      {['quotes', 'orders', 'challans', 'invoices'].map((tab) => <Route key={tab} path={`${tab}/:id`} element={<SalesForm key={pathname + search} tab={tab} />} />)}
      <Route path=":tab" element={<SalesTab />} />
      <Route path="*" element={<Navigate to="/sales/orders" replace />} />
    </Routes>
  );
}

function SalesTab() {
  const { tab } = useParams();
  const q = useApi('/sales');
  if (!TABS[tab]) return <Navigate to="/sales/orders" replace />;
  return <Loaded q={q}>{(ctx) => <TabPage key={tab} tab={tab} ctx={ctx} />}</Loaded>;
}

function TabPage({ tab, ctx }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [openWindow, open] = useState(null);
  const { label, newLabel, newTab = tab, List, add, missing } = TABS[tab];

  // What every list and window works with. open(<Window />) shows a window; done() says what was saved and loads the page again.
  const s = {
    ctx,
    open,
    close: () => open(null),
    done: (message, toTab) => {
      const filter = params.get('filter');
      toast(message, 'success');
      open(null);
      navigate(toTab ? `/sales/${toTab}` : `/sales/${tab}${filter ? `?filter=${filter}` : ''}`);
    }
  };

  const justSaved = tab === 'invoices' ? params.get('open') : null;
  useEffect(() => { if (justSaved) open(<InvoiceWindow s={s} id={justSaved} />); }, [justSaved]);

  const addNew = () => {
    if (!add) navigate(`/sales/${newTab}/new`);
    else if (missing?.(ctx)) toast(missing(ctx));
    else open(add(s));
  };

  return (
    <>
      <PageHeader title="Sales" subtitle="Quote, take orders, bill subscriptions, invoice with GST and collect payments.">
        <button type="button" className="btn btn-primary btn-sm" id="sales-new" onClick={addNew}>{newLabel}</button>
      </PageHeader>
      <div className="subtabs" role="tablist">
        {BAR.map(([text, tabs]) => (tabs.length > 1
          ? <MenuTab key={text} label={text} tabs={tabs} active={tab} />
          : <button key={text} type="button" role="tab" data-subtab={tabs[0]} className={`subtab ${tabs[0] === tab ? 'active' : ''}`} aria-selected={tabs[0] === tab} onClick={() => navigate(`/sales/${tabs[0]}`)}>{text}</button>))}
      </div>
      {['challans', 'returns', 'credits'].includes(tab) && <h3 className="sales-view-title">{label}</h3>}
      <div id="sales-tab-body"><List s={s} params={params} /></div>
      {openWindow}
    </>
  );
}

function MenuTab({ label, tabs, active }) {
  const navigate = useNavigate();
  const [isOpen, setOpen] = useState(false);
  const button = useRef(null);
  const menu = useRef(null);
  const on = tabs.includes(active);

  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    const at = button.current.getBoundingClientRect();
    menu.current.style.top = `${at.bottom + 4}px`;
    menu.current.style.left = `${Math.min(at.left, window.innerWidth - menu.current.offsetWidth - 8)}px`;
    menu.current.querySelector('button').focus();
    const close = () => setOpen(false);
    const onPress = (e) => { if (!menu.current.contains(e.target) && !button.current.contains(e.target)) close(); };
    const onKey = (e) => {
      const items = [...menu.current.querySelectorAll('button')];
      if (e.key === 'Escape') {
        close();
        button.current.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
      }
    };
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
  }, [isOpen]);

  return (
    <>
      <button ref={button} type="button" role="tab" data-menu={tabs[0]} className={`subtab has-menu ${on ? 'active' : ''}`} aria-haspopup="menu" aria-expanded={isOpen} aria-selected={on} onClick={() => setOpen(!isOpen)}>
        {label}
        <svg className="subtab-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {isOpen && createPortal(
        <div ref={menu} id="sales-tab-menu" className="tab-menu" role="menu">
          {tabs.map((id) => <button key={id} type="button" role="menuitem" className={`tab-menu-item ${id === active ? 'active' : ''}`} data-go={id} onClick={() => { setOpen(false); navigate(`/sales/${id}`); }}>{TABS[id].label}</button>)}
        </div>,
        document.body
      )}
    </>
  );
}
