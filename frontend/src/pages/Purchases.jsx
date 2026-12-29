// Purchases: one page, three tabs. Goods receipts, bills of materials (with the purchase planner), purchase orders.
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { useApi } from '../api.js';
import { seesPurchasePrices, useSession } from '../session.js';
import { PageHeader, SubTabs } from '../ui.jsx';
import Boms, { BomEditor } from './Boms.jsx';
import PurchaseOrders, { isOpen } from './PurchaseOrders.jsx';
import Receipts from './Receipts.jsx';

// The gatekeeper gets the goods receipt alone: orders and bills of materials hold prices.
export default function Purchases() {
  return seesPurchasePrices(useSession().user) ? <AllPurchases /> : <GateReceipts />;
}

function GateReceipts() {
  return (
    <>
      <PageHeader title="Goods Receipts" subtitle="Record the material that arrives at the gate." />
      <Routes>
        <Route path="receipts" element={<Receipts />} />
        <Route path="*" element={<Navigate to="/purchases/receipts" replace />} />
      </Routes>
    </>
  );
}

function AllPurchases() {
  const navigate = useNavigate();
  const tab = useLocation().pathname.split('/')[2];
  const q = useApi('/purchase-orders');
  return (
    <>
      <PageHeader title="Purchases" subtitle="Receive raw material, maintain bills of materials, and turn production plans into purchase orders." />
      <SubTabs
        active={tab}
        onSelect={(id) => navigate(`/purchases/${id}`)}
        tabs={[
          { id: 'receipts', label: 'Goods Receipts' },
          { id: 'bom', label: 'Bill of Materials', count: q.data?.boms.length },
          { id: 'orders', label: 'Purchase Orders', count: q.data?.orders.filter(isOpen).length }
        ]}
      />
      <Routes>
        <Route path="receipts" element={<Receipts />} />
        <Route path="bom" element={<Boms />} />
        <Route path="bom/:id" element={<BomEditor />} />
        <Route path="orders" element={<PurchaseOrders q={q} />} />
        <Route path="*" element={<Navigate to="/purchases/receipts" replace />} />
      </Routes>
    </>
  );
}
