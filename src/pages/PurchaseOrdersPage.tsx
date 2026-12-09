import React, { useEffect, useState } from 'react';
import { ClipboardCheck, Eye, Plus, Search, XCircle } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { poStatusProps, StatusLabel } from '../components/StatusLabel.tsx';
import {
  AppSettings,
  AuthUser,
  Product,
  PurchaseOrder,
  ReceptionRecord,
} from '../shared/types.ts';

interface PurchaseOrdersPageProps {
  user: AuthUser;
  settings: AppSettings;
  initialFilter?: Record<string, string>;
  onNavigateToReception: (poId: number) => void;
  onRefreshNotifications: () => void;
}

export function PurchaseOrdersPage({
  user,
  settings,
  initialFilter,
  onNavigateToReception,
  onRefreshNotifications,
}: PurchaseOrdersPageProps) {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState(initialFilter?.search ?? '');
  const [statusFilter, setStatusFilter] = useState(initialFilter?.status ?? 'all');
  const [overdueOnly, setOverdueOnly] = useState(initialFilter?.overdue === 'true');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Detail modal
  const [detailOrder, setDetailOrder] = useState<{
    po: PurchaseOrder;
    receptions: Array<Record<string, unknown>>;
  } | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [poRef, setPoRef] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState(
    new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  );
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<Array<{ productId: number; qtyOrdered: string }>>([
    { productId: 0, qtyOrdered: '10' },
  ]);
  const [createError, setCreateError] = useState('');
  const [saving, setSaving] = useState(false);

  // Cancel confirm
  const [cancelTarget, setCancelTarget] = useState<PurchaseOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  const canManage = user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('po.manage');
  const canCancel = user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('po.cancel');
  const canReceive =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('receptions.create');

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        status: statusFilter,
        overdue: overdueOnly ? 'true' : 'false',
      });
      const [poRes, prodRes] = await Promise.all([
        apiRequest<{ purchaseOrders: PurchaseOrder[] }>(`/purchase-orders?${qs.toString()}`),
        apiRequest<{ products: Product[] }>('/products?status=active'),
      ]);
      setOrders(poRes.purchaseOrders);
      setProducts(prodRes.products);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load purchase orders.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [search, statusFilter, overdueOnly]);

  useEffect(() => {
    if (initialFilter) {
      if (initialFilter.search !== undefined) setSearch(initialFilter.search);
      if (initialFilter.status !== undefined) setStatusFilter(initialFilter.status);
      if (initialFilter.overdue !== undefined) setOverdueOnly(initialFilter.overdue === 'true');
    }
  }, [initialFilter]);

  const openDetail = async (id: number) => {
    try {
      const res = await apiRequest<{
        purchaseOrder: PurchaseOrder;
        receptions: Array<Record<string, unknown>>;
      }>(`/purchase-orders/${id}`);
      setDetailOrder({ po: res.purchaseOrder, receptions: res.receptions });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load PO details.',
      });
    }
  };

  const openCreate = () => {
    setPoRef('');
    setSupplierName('');
    setSupplierContact('');
    setOrderDate(new Date().toISOString().slice(0, 10));
    setExpectedDate(new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
    setRemarks('');
    setLines([{ productId: products[0]?.id ?? 0, qtyOrdered: '10' }]);
    setCreateError('');
    setCreateOpen(true);
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    setSaving(true);
    try {
      await apiRequest('/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          poReference: poRef,
          supplierName,
          supplierContact,
          orderDate,
          expectedDeliveryDate: expectedDate,
          remarks,
          lines: lines.map((l) => ({
            productId: Number(l.productId),
            qtyOrdered: Number(l.qtyOrdered),
          })),
        }),
      });
      setCreateOpen(false);
      setBanner({ type: 'success', text: 'Purchase order created.' });
      await fetchOrders();
      onRefreshNotifications();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create purchase order.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelPo = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      await apiRequest(`/purchase-orders/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      });
      setCancelTarget(null);
      setCancelReason('');
      setBanner({ type: 'success', text: `Purchase order ${cancelTarget.poReference} cancelled.` });
      await fetchOrders();
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to cancel purchase order.',
      });
      setCancelTarget(null);
    } finally {
      setCancelBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {banner && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
            banner.type === 'success'
              ? 'bg-[#39865A]/10 border-[#39865A]/30 text-[#2B6644]'
              : 'bg-[#C84B4B]/10 border-[#C84B4B]/30 text-[#C84B4B]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO reference, supplier, or remarks..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            aria-label="Filter by PO status"
          >
            <option value="all">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Partially Received">Partially Received</option>
            <option value="Completed">Completed</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Overdue Only</span>
          </label>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Purchase Order</span>
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-slate-500">Loading purchase orders...</div>
        ) : orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No purchase orders match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">PO Reference</th>
                  {settings.enableSuppliers && (
                    <th className="text-left px-4 py-3 font-semibold">Supplier</th>
                  )}
                  <th className="text-left px-4 py-3 font-semibold">Order Date</th>
                  <th className="text-left px-4 py-3 font-semibold">Expected Date</th>
                  <th className="text-right px-4 py-3 font-semibold">Ordered</th>
                  <th className="text-right px-4 py-3 font-semibold">Received</th>
                  <th className="text-right px-4 py-3 font-semibold">Remaining</th>
                  <th className="text-left px-4 py-3 font-semibold">Status</th>
                  <th className="text-right px-4 py-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {orders.map((po) => {
                  const st = poStatusProps(po.status, po.isOverdue);
                  return (
                    <tr key={po.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                        {po.poReference}
                      </td>
                      {settings.enableSuppliers && (
                        <td className="px-4 py-3 text-slate-700">{po.supplierName || '-'}</td>
                      )}
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{po.orderDate}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {po.expectedDeliveryDate}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {po.totalOrdered}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#39865A] font-semibold">
                        {po.totalReceived}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                        {po.totalRemaining}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel label={st.label} tone={st.tone} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetail(po.id)}
                            title="View order lines & receptions"
                            className="p-1.5 text-slate-600 hover:text-[#17365D] hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canReceive &&
                            (po.status === 'Pending' || po.status === 'Partially Received') && (
                              <button
                                type="button"
                                onClick={() => onNavigateToReception(po.id)}
                                title="Register reception"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded cursor-pointer"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                <span>Receive</span>
                              </button>
                            )}
                          {canCancel &&
                            (po.status === 'Pending' || po.status === 'Partially Received') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCancelTarget(po);
                                  setCancelReason('');
                                }}
                                title="Cancel order"
                                className="p-1.5 text-slate-500 hover:text-[#C84B4B] hover:bg-slate-100 rounded cursor-pointer"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create PO Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">Create Purchase Order</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreatePo} className="p-6 space-y-4 overflow-y-auto">
              {createError && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {createError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PO Reference
                  </label>
                  <input
                    type="text"
                    value={poRef}
                    onChange={(e) => setPoRef(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Order Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expected Delivery Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              {settings.enableSuppliers && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Supplier Name
                    </label>
                    <input
                      type="text"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Supplier Contact
                    </label>
                    <input
                      type="text"
                      value={supplierContact}
                      onChange={(e) => setSupplierContact(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-semibold text-slate-800">Ordered Products</span>
                  <button
                    type="button"
                    onClick={() =>
                      setLines([...lines, { productId: products[0]?.id ?? 0, qtyOrdered: '10' }])
                    }
                    className="text-xs font-semibold text-[#17365D] hover:underline cursor-pointer"
                  >
                    + Add Product Line
                  </button>
                </div>
                <div className="space-y-2">
                  {lines.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={line.productId}
                        onChange={(e) => {
                          const copy = [...lines];
                          copy[idx].productId = Number(e.target.value);
                          setLines(copy);
                        }}
                        className="col-span-8 px-2.5 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      >
                        <option value={0}>Select product...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.productCode} — {p.name} ({p.unit})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={line.qtyOrdered}
                        onChange={(e) => {
                          const copy = [...lines];
                          copy[idx].qtyOrdered = e.target.value;
                          setLines(copy);
                        }}
                        className="col-span-3 px-2.5 py-2 text-sm border border-slate-300 rounded-md font-mono"
                      />
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                          className="col-span-1 text-xs text-[#C84B4B] hover:underline cursor-pointer"
                        >
                          Rm
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Creating...' : 'Create Purchase Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PO Detail Modal */}
      {detailOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">
                  Purchase Order {detailOrder.po.poReference}
                </h2>
                <p className="text-xs text-slate-200 mt-0.5">
                  Ordered: {detailOrder.po.orderDate} · Expected:{' '}
                  {detailOrder.po.expectedDeliveryDate} · Created by:{' '}
                  {detailOrder.po.createdByName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrder(null)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-6 space-y-5 overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md p-4 text-sm">
                <div>
                  <span className="text-slate-500">Supplier:</span>{' '}
                  <span className="font-medium text-slate-900">
                    {detailOrder.po.supplierName || '-'}
                  </span>
                </div>
                <StatusLabel
                  {...poStatusProps(detailOrder.po.status, detailOrder.po.isOverdue)}
                />
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">Ordered Line Items</h3>
                <table className="w-full text-sm border border-slate-200">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Code</th>
                      <th className="text-left px-3 py-2 font-semibold">Product</th>
                      <th className="text-right px-3 py-2 font-semibold">Ordered</th>
                      <th className="text-right px-3 py-2 font-semibold">Received</th>
                      <th className="text-right px-3 py-2 font-semibold">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {detailOrder.po.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2 font-mono text-xs">{l.productCode}</td>
                        <td className="px-3 py-2">{l.productName}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {l.qtyOrdered} {l.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-[#39865A] font-semibold">
                          {l.qtyReceived} {l.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                          {l.qtyRemaining} {l.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">
                  Partial & Full Reception History ({detailOrder.receptions.length})
                </h3>
                {detailOrder.receptions.length === 0 ? (
                  <p className="text-sm text-slate-500">No deliveries received yet.</p>
                ) : (
                  <table className="w-full text-xs border border-slate-200">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Sheet No</th>
                        <th className="text-left px-3 py-2 font-semibold">Date</th>
                        <th className="text-left px-3 py-2 font-semibold">Product</th>
                        <th className="text-right px-3 py-2 font-semibold">Received</th>
                        <th className="text-right px-3 py-2 font-semibold">Remaining</th>
                        <th className="text-left px-3 py-2 font-semibold">Received By</th>
                        <th className="text-left px-3 py-2 font-semibold">Recorded By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {detailOrder.receptions.map((r) => (
                        <tr key={Number(r.id)}>
                          <td className="px-3 py-2 font-mono">
                            {String(r.reception_sheet_number)}
                          </td>
                          <td className="px-3 py-2 font-mono">{String(r.reception_date)}</td>
                          <td className="px-3 py-2">{String(r.product_code)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[#39865A] font-semibold">
                            +{Number(r.qty_received)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {Number(r.qty_remaining)}
                          </td>
                          <td className="px-3 py-2">{String(r.received_by)}</td>
                          <td className="px-3 py-2">{String(r.recorded_by_name)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cancel PO Confirm */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={`Cancel Purchase Order ${cancelTarget?.poReference}?`}
        message="Cancelling stops future deliveries on this purchase order. Historical receptions remain preserved."
        confirmLabel="Cancel Order"
        danger
        busy={cancelBusy}
        onConfirm={handleCancelPo}
        onCancel={() => setCancelTarget(null)}
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Cancellation Reason
          </label>
          <input
            type="text"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
