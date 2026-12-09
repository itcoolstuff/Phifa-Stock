import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, Plus, Printer, Search } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client.ts';
import {
  AppSettings,
  AuthUser,
  PurchaseOrder,
  ReceptionRecord,
} from '../shared/types.ts';

interface ReceptionsPageProps {
  user: AuthUser;
  settings: AppSettings;
  preselectedPoId?: number | null;
  onClearPreselectedPo?: () => void;
  onRefreshNotifications: () => void;
}

export function ReceptionsPage({
  user,
  settings,
  preselectedPoId,
  onClearPreselectedPo,
  onRefreshNotifications,
}: ReceptionsPageProps) {
  const [receptions, setReceptions] = useState<ReceptionRecord[]>([]);
  const [openOrders, setOpenOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [receivedByFilter, setReceivedByFilter] = useState('');
  const [recordedByFilter, setRecordedByFilter] = useState('');

  // Create Reception Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [sheetNumber, setSheetNumber] = useState('');
  const [selectedPoId, setSelectedPoId] = useState<number>(0);
  const [selectedLineId, setSelectedLineId] = useState<number>(0);
  const [receptionDate, setReceptionDate] = useState(new Date().toISOString().slice(0, 10));
  const [qtyReceived, setQtyReceived] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [remarks, setRemarks] = useState('');
  const [overReceiveAuth, setOverReceiveAuth] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Preview Document Modal
  const [previewDoc, setPreviewDoc] = useState<ReceptionRecord | null>(null);

  const canCreate =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('receptions.create');
  const canOverReceive =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('receptions.over_receive');

  const fetchData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        dateFrom,
        dateTo,
        receivedBy: receivedByFilter,
        recordedBy: recordedByFilter,
      });
      const [recRes, poRes] = await Promise.all([
        apiRequest<{ receptions: ReceptionRecord[] }>(`/receptions?${qs.toString()}`),
        apiRequest<{ purchaseOrders: PurchaseOrder[] }>('/purchase-orders'),
      ]);
      setReceptions(recRes.receptions);
      const activePos = poRes.purchaseOrders.filter(
        (po) => po.status === 'Pending' || po.status === 'Partially Received'
      );
      setOpenOrders(activePos);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load receptions.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [search, dateFrom, dateTo, receivedByFilter, recordedByFilter]);

  useEffect(() => {
    if (preselectedPoId && openOrders.length > 0 && canCreate) {
      const found = openOrders.find((p) => p.id === preselectedPoId);
      if (found) {
        openCreateModal(found);
      }
      onClearPreselectedPo?.();
    }
  }, [preselectedPoId, openOrders]);

  const openCreateModal = (poOverride?: PurchaseOrder) => {
    const firstPo = poOverride ?? openOrders[0];
    const firstLine = firstPo?.lines.find((l) => l.qtyRemaining > 0) ?? firstPo?.lines[0];
    setSheetNumber('');
    setSelectedPoId(firstPo?.id ?? 0);
    setSelectedLineId(firstLine?.id ?? 0);
    setReceptionDate(new Date().toISOString().slice(0, 10));
    setQtyReceived(firstLine ? String(firstLine.qtyRemaining) : '');
    setReceivedBy('');
    setRemarks('');
    setOverReceiveAuth(false);
    setFormError('');
    setModalOpen(true);
  };

  const selectedPo = openOrders.find((p) => p.id === selectedPoId);
  const selectedLine = selectedPo?.lines.find((l) => l.id === selectedLineId);
  const qtyNum = Number(qtyReceived || 0);
  const exceedsRemaining =
    selectedLine !== undefined && qtyNum > selectedLine.qtyRemaining;

  const handleSubmitReception = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const res = await apiRequest<{ reception: ReceptionRecord }>('/receptions', {
        method: 'POST',
        body: JSON.stringify({
          receptionSheetNumber: sheetNumber,
          poId: selectedPoId,
          poLineId: selectedLineId,
          receptionDate,
          qtyReceived: Number(qtyReceived),
          receivedBy,
          remarks,
          overReceiveAuthorized: overReceiveAuth,
          idempotencyKey: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
      setModalOpen(false);
      setPreviewDoc(res.reception);
      setBanner({
        type: 'success',
        text: `Reception ${res.reception.receptionSheetNumber} validated (+${res.reception.qtyReceived} ${res.reception.unit}).`,
      });
      await fetchData();
      onRefreshNotifications();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to register reception.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {banner && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between no-print ${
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

      {/* Search & Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Sheet No, PO ref, product code/name..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <input
            type="text"
            value={receivedByFilter}
            onChange={(e) => setReceivedByFilter(e.target.value)}
            placeholder="Received by..."
            className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-md"
          />

          <input
            type="text"
            value={recordedByFilter}
            onChange={(e) => setRecordedByFilter(e.target.value)}
            placeholder="Recorded by..."
            className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-md"
          />

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md"
            aria-label="Reception date from"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md"
            aria-label="Reception date to"
          />
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => openCreateModal()}
            disabled={openOrders.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>Register Reception</span>
          </button>
        )}
      </div>

      {/* Receptions Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-slate-500">Loading reception history...</div>
        ) : receptions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No reception records match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Sheet No</th>
                  <th className="text-left px-4 py-3 font-semibold">PO Ref</th>
                  <th className="text-left px-4 py-3 font-semibold">Date</th>
                  <th className="text-left px-4 py-3 font-semibold">Product</th>
                  <th className="text-right px-4 py-3 font-semibold">Received</th>
                  <th className="text-right px-4 py-3 font-semibold">To Date / Expected</th>
                  <th className="text-right px-4 py-3 font-semibold">Remaining</th>
                  <th className="text-left px-4 py-3 font-semibold">Received By</th>
                  <th className="text-left px-4 py-3 font-semibold">Recorded By</th>
                  <th className="text-right px-4 py-3 font-semibold">Documents</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {receptions.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                      {r.receptionSheetNumber}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#17365D]">
                      {r.poReference}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {r.receptionDate}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs text-slate-700">{r.productCode}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-900">{r.productName}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#39865A]">
                      +{r.qtyReceived} {r.unit}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-600">
                      {r.qtyReceivedToDate} / {r.qtyExpectedFromOrder}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      {r.qtyRemaining}
                    </td>
                    <td className="px-4 py-3 text-slate-700 text-xs">{r.receivedBy}</td>
                    <td className="px-4 py-3 text-slate-700 text-xs">{r.recordedByName}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(r)}
                          className="px-2 py-1 text-xs font-medium text-[#17365D] border border-[#17365D]/30 rounded hover:bg-[#EBF1F8] cursor-pointer"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadProtectedFile(
                              `/receptions/${r.id}/export/pdf`,
                              `PHIFA_Reception_${r.receptionSheetNumber}.pdf`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadProtectedFile(
                              `/receptions/${r.id}/export/xlsx`,
                              `PHIFA_Reception_${r.receptionSheetNumber}.xlsx`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          <span>Excel</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Register Reception Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">Register Stock Reception</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSubmitReception} className="p-6 space-y-4 overflow-y-auto">
              {formError && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Reception Sheet Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={sheetNumber}
                    onChange={(e) => setSheetNumber(e.target.value)}
                    placeholder="Manual sheet number (e.g. REC-2026-014)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Reception Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={receptionDate}
                    onChange={(e) => setReceptionDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Purchase Order *
                </label>
                <select
                  required
                  value={selectedPoId}
                  onChange={(e) => {
                    const pid = Number(e.target.value);
                    setSelectedPoId(pid);
                    const po = openOrders.find((o) => o.id === pid);
                    const ln = po?.lines.find((l) => l.qtyRemaining > 0) ?? po?.lines[0];
                    setSelectedLineId(ln?.id ?? 0);
                    setQtyReceived(ln ? String(ln.qtyRemaining) : '');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {openOrders.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.poReference} — {po.supplierName || 'No Supplier'} ({po.status})
                    </option>
                  ))}
                </select>
              </div>

              {selectedPo && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Order Product Line *
                  </label>
                  <select
                    required
                    value={selectedLineId}
                    onChange={(e) => {
                      const lid = Number(e.target.value);
                      setSelectedLineId(lid);
                      const ln = selectedPo.lines.find((l) => l.id === lid);
                      setQtyReceived(ln ? String(ln.qtyRemaining) : '');
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {selectedPo.lines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.productCode} — {l.productName} (Ordered: {l.qtyOrdered}, Received:{' '}
                        {l.qtyReceived}, Remaining: {l.qtyRemaining})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedLine && (
                <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Ordered</div>
                    <div className="font-mono font-semibold text-slate-900 mt-0.5">
                      {selectedLine.qtyOrdered} {selectedLine.unit}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Received to Date</div>
                    <div className="font-mono font-semibold text-[#39865A] mt-0.5">
                      {selectedLine.qtyReceived} {selectedLine.unit}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Remaining</div>
                    <div className="font-mono font-semibold text-[#17365D] mt-0.5">
                      {selectedLine.qtyRemaining} {selectedLine.unit}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Quantity Received Now *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="any"
                    value={qtyReceived}
                    onChange={(e) => setQtyReceived(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Physically Received By *
                  </label>
                  <input
                    type="text"
                    required
                    value={receivedBy}
                    onChange={(e) => setReceivedBy(e.target.value)}
                    placeholder="Person who received the goods"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                <strong>Recorded By (System User):</strong> {user.fullName} ({user.username})
              </div>

              {exceedsRemaining && (
                <div className="p-3 bg-[#D6A32C]/15 border border-[#D6A32C]/40 rounded-md text-xs text-[#7A5608] space-y-2">
                  <div>
                    Entered quantity ({qtyNum}) exceeds remaining PO quantity (
                    {selectedLine?.qtyRemaining}).
                  </div>
                  {settings.allowOverReceiveWithAuth && canOverReceive ? (
                    <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overReceiveAuth}
                        onChange={(e) => setOverReceiveAuth(e.target.checked)}
                      />
                      <span>Authorize Over-Receiving Beyond Ordered Amount</span>
                    </label>
                  ) : (
                    <div className="font-semibold text-[#C84B4B]">
                      You do not have authorization to receive more than the ordered quantity.
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Remarks</label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Condition of goods, partial delivery notes..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Validating...' : 'Validate & Add to Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Distinct Incoming Reception Document Preview */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col print-only-container">
            <div className="px-6 py-3 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-3 no-print">
              <span className="text-sm font-semibold text-slate-800">
                Incoming Reception Document — {previewDoc.receptionSheetNumber}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#17365D] rounded cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadProtectedFile(
                      `/receptions/${previewDoc.id}/export/pdf`,
                      `PHIFA_Reception_${previewDoc.receptionSheetNumber}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadProtectedFile(
                      `/receptions/${previewDoc.id}/export/xlsx`,
                      `PHIFA_Reception_${previewDoc.receptionSheetNumber}.xlsx`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="p-8 overflow-y-auto space-y-6 bg-white">
              <div className="bg-[#17365D] text-white p-5 rounded-md">
                <div className="text-xs uppercase tracking-wider text-slate-200">
                  Incoming Goods Verification
                </div>
                <h2 className="text-xl font-bold mt-1">
                  {settings.companyName} — RECEPTION DOCUMENT
                </h2>
                <div className="mt-2 text-xs font-mono text-slate-100">
                  Sheet No: {previewDoc.receptionSheetNumber} · Purchase Order:{' '}
                  {previewDoc.poReference} · Reception Date: {previewDoc.receptionDate}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4 text-sm">
                <div>
                  <div className="text-xs font-semibold text-slate-500 uppercase">
                    Physically Received By
                  </div>
                  <div className="font-semibold text-slate-900 mt-1">
                    {previewDoc.receivedBy}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-500 uppercase">
                    Recorded in System By
                  </div>
                  <div className="font-semibold text-slate-900 mt-1">
                    {previewDoc.recordedByName}
                  </div>
                </div>
              </div>

              <table className="w-full text-sm border border-slate-200">
                <thead className="bg-[#17365D] text-white text-xs">
                  <tr>
                    <th className="text-left px-3 py-2.5 font-semibold">Product Code</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Description</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Expected</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Received Now</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Total Received</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Remaining</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="px-3 py-3 font-mono text-xs">{previewDoc.productCode}</td>
                    <td className="px-3 py-3">{previewDoc.productName}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {previewDoc.qtyExpectedFromOrder} {previewDoc.unit}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-[#39865A]">
                      {previewDoc.qtyReceived} {previewDoc.unit}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {previewDoc.qtyReceivedToDate} {previewDoc.unit}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold">
                      {previewDoc.qtyRemaining} {previewDoc.unit}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-4">
                <strong>Remarks:</strong> {previewDoc.remarks || 'No remarks recorded.'}
              </div>

              <div className="grid grid-cols-2 gap-12 pt-8 text-xs text-slate-600">
                <div className="border-t border-slate-400 pt-2">
                  Physical Receiver Signature ({previewDoc.receivedBy})
                </div>
                <div className="border-t border-slate-400 pt-2 text-right">
                  Stock Verification Signature ({previewDoc.recordedByName})
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
