import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, Plus, Printer, RotateCcw, Search } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import {
  AppSettings,
  AuthUser,
  IssueSlip,
  MovementType,
  Product,
  StockMovement,
} from '../shared/types.ts';

interface MovementsPageProps {
  user: AuthUser;
  settings: AppSettings;
  onRefreshNotifications: () => void;
}

export function MovementsPage({
  user,
  settings,
  onRefreshNotifications,
}: MovementsPageProps) {
  const [activeTab, setActiveTab] = useState<'ledger' | 'slips'>('ledger');
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [slips, setSlips] = useState<IssueSlip[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Record movement modal
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [moveProductId, setMoveProductId] = useState<number>(0);
  const [moveType, setMoveType] = useState<MovementType>('ENTRY');
  const [moveQty, setMoveQty] = useState('1');
  const [adjustDir, setAdjustDir] = useState<'INCREASE' | 'DECREASE'>('INCREASE');
  const [moveReason, setMoveReason] = useState('');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState('');

  // Reversal confirm
  const [reverseTarget, setReverseTarget] = useState<StockMovement | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseBusy, setReverseBusy] = useState(false);

  // Issue Slip Creation Modal
  const [slipModalOpen, setSlipModalOpen] = useState(false);
  const [slipNumber, setSlipNumber] = useState('');
  const [slipDate, setSlipDate] = useState(new Date().toISOString().slice(0, 10));
  const [slipDocType, setSlipDocType] = useState('Stock Issue / Sales Slip');
  const [slipStatus, setSlipStatus] = useState('ISSUED');
  const [clientNumber, setClientNumber] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [sellerName, setSellerName] = useState(user.fullName);
  const [depotType, setDepotType] = useState('A');
  const [slipRemarks, setSlipRemarks] = useState('');
  const [slipLines, setSlipLines] = useState<
    Array<{ productId: number; quantity: string; unitPrice: string }>
  >([{ productId: 0, quantity: '1', unitPrice: '0' }]);
  const [slipError, setSlipError] = useState('');
  const [slipBusy, setSlipBusy] = useState(false);

  // Preview Issue Slip Modal
  const [previewSlip, setPreviewSlip] = useState<IssueSlip | null>(null);

  const canEntry = user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('movements.entry');
  const canExit = user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('movements.exit');
  const canAdjust = user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('movements.adjust');
  const canReverse = user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('movements.reverse');

  const fetchAll = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        movementType: typeFilter,
        dateFrom,
        dateTo,
      });
      const [movRes, prodRes, slipRes] = await Promise.all([
        apiRequest<{ movements: StockMovement[] }>(`/movements?${qs.toString()}`),
        apiRequest<{ products: Product[] }>('/products?status=active'),
        apiRequest<{ issueSlips: IssueSlip[] }>('/issue-slips'),
      ]);
      setMovements(movRes.movements);
      setProducts(prodRes.products);
      setSlips(slipRes.issueSlips);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load movements.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, [search, typeFilter, dateFrom, dateTo]);

  const openMovementModal = () => {
    setMoveProductId(products[0]?.id ?? 0);
    setMoveType(canEntry ? 'ENTRY' : canExit ? 'EXIT' : 'ADJUSTMENT');
    setMoveQty('1');
    setAdjustDir('INCREASE');
    setMoveReason('');
    setMoveError('');
    setMoveModalOpen(true);
  };

  const handleCreateMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setMoveError('');
    setMoveBusy(true);
    try {
      await apiRequest('/movements', {
        method: 'POST',
        body: JSON.stringify({
          productId: moveProductId,
          movementType: moveType,
          quantity: Number(moveQty),
          adjustmentDirection: adjustDir,
          reason: moveReason,
          idempotencyKey: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        }),
      });
      setMoveModalOpen(false);
      setBanner({ type: 'success', text: 'Stock movement recorded successfully.' });
      await fetchAll();
      onRefreshNotifications();
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Unable to record movement.');
    } finally {
      setMoveBusy(false);
    }
  };

  const handleReverseMovement = async () => {
    if (!reverseTarget) return;
    setReverseBusy(true);
    try {
      await apiRequest(`/movements/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason }),
      });
      setReverseTarget(null);
      setReverseReason('');
      setBanner({ type: 'success', text: 'Controlled reversal movement created.' });
      await fetchAll();
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Reversal failed.',
      });
      setReverseTarget(null);
    } finally {
      setReverseBusy(false);
    }
  };

  const openSlipModal = () => {
    const firstProd = products[0];
    setSlipNumber('');
    setSlipDate(new Date().toISOString().slice(0, 10));
    setSlipDocType('Stock Issue / Sales Slip');
    setSlipStatus('ISSUED');
    setClientNumber('');
    setClientName('');
    setClientAddress('');
    setClientPhone('');
    setSellerName(user.fullName);
    setDepotType('A');
    setSlipRemarks('');
    setSlipLines([
      {
        productId: firstProd?.id ?? 0,
        quantity: '1',
        unitPrice: String(firstProd?.unitPrice ?? 0),
      },
    ]);
    setSlipError('');
    setSlipModalOpen(true);
  };

  const handleCreateSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    setSlipError('');
    setSlipBusy(true);
    try {
      const res = await apiRequest<{ issueSlip: IssueSlip }>('/issue-slips', {
        method: 'POST',
        body: JSON.stringify({
          slipNumber,
          issueDate: slipDate,
          branchName: settings.branchName,
          documentType: slipDocType,
          transactionStatus: slipStatus,
          clientNumber,
          clientName,
          clientAddress,
          clientPhone,
          sellerName,
          depotType,
          remarks: slipRemarks,
          items: slipLines.map((l) => ({
            productId: Number(l.productId),
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
          })),
        }),
      });
      setSlipModalOpen(false);
      setPreviewSlip(res.issueSlip);
      setActiveTab('slips');
      setBanner({
        type: 'success',
        text: `Stock Issue Slip ${res.issueSlip.slipNumber} created and stock deducted.`,
      });
      await fetchAll();
      onRefreshNotifications();
    } catch (err) {
      setSlipError(err instanceof Error ? err.message : 'Unable to create issue slip.');
    } finally {
      setSlipBusy(false);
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

      {/* Tabs + Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('ledger')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer transition-colors ${
              activeTab === 'ledger'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Movements Ledger ({movements.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('slips')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer transition-colors ${
              activeTab === 'slips'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Stock Issue / Sales Slips ({slips.length})
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          {(canEntry || canExit || canAdjust) && (
            <button
              type="button"
              onClick={openMovementModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Record Movement</span>
            </button>
          )}
          {canExit && (
            <button
              type="button"
              onClick={openSlipModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#17365D] bg-white border border-[#17365D] hover:bg-[#EBF1F8] rounded-md cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              <span>New Issue / Sales Slip</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'ledger' ? (
        <>
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3 no-print">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reference, product, or remarks..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              aria-label="Filter by movement type"
            >
              <option value="all">All Movement Types</option>
              <option value="ENTRY">ENTRY</option>
              <option value="EXIT">EXIT</option>
              <option value="ADJUSTMENT">ADJUSTMENT</option>
            </select>

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md"
              aria-label="From date"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md"
              aria-label="To date"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {loading ? (
              <div className="p-8 text-sm text-slate-500">Loading stock movements...</div>
            ) : movements.length === 0 ? (
              <div className="p-8 text-sm text-slate-500 text-center">
                No stock movements match the current filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-3 font-semibold">Reference</th>
                      <th className="text-left px-4 py-3 font-semibold">Date & Time</th>
                      <th className="text-left px-4 py-3 font-semibold">Product</th>
                      <th className="text-left px-4 py-3 font-semibold">Type</th>
                      <th className="text-right px-4 py-3 font-semibold">Delta</th>
                      <th className="text-right px-4 py-3 font-semibold">Prev / New</th>
                      <th className="text-left px-4 py-3 font-semibold">User</th>
                      <th className="text-left px-4 py-3 font-semibold">Reason / Document</th>
                      <th className="text-right px-4 py-3 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {movements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                          {m.reference}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {m.createdAt.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs text-slate-700">{m.productCode}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="text-slate-900">{m.productName}</span>
                        </td>
                        <td className="px-4 py-3">
                          <StatusLabel
                            label={m.movementType}
                            tone={
                              m.movementType === 'ENTRY'
                                ? 'success'
                                : m.movementType === 'EXIT'
                                  ? 'info'
                                  : 'warning'
                            }
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta} {m.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                          {m.previousStock} → {m.resultingStock}
                        </td>
                        <td className="px-4 py-3 text-slate-700 text-xs">{m.recordedByName}</td>
                        <td className="px-4 py-3 text-slate-600 text-xs max-w-xs">
                          <div>{m.reason}</div>
                          {(m.relatedPoReference || m.relatedReceptionSheet || m.issueSlipNumber) && (
                            <div className="text-[11px] font-mono text-[#17365D] mt-0.5">
                              {m.relatedPoReference && `PO: ${m.relatedPoReference} `}
                              {m.relatedReceptionSheet && `Sheet: ${m.relatedReceptionSheet} `}
                              {m.issueSlipNumber && `Slip: ${m.issueSlipNumber}`}
                            </div>
                          )}
                          {m.isReversed && (
                            <div className="text-[11px] font-semibold text-[#C84B4B] mt-0.5">
                              Reversed
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {canReverse && !m.isReversed && !m.reversedMovementId && !m.relatedReceptionId && (
                            <button
                              type="button"
                              onClick={() => {
                                setReverseTarget(m);
                                setReverseReason('');
                              }}
                              title="Reverse movement"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reverse</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {slips.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No stock issue / sales slips created yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">No Fiche</th>
                    <th className="text-left px-4 py-3 font-semibold">Date</th>
                    <th className="text-left px-4 py-3 font-semibold">Document Type</th>
                    <th className="text-left px-4 py-3 font-semibold">Client</th>
                    <th className="text-left px-4 py-3 font-semibold">Seller / Resp.</th>
                    <th className="text-right px-4 py-3 font-semibold">Articles</th>
                    {settings.enableFinancialFields && (
                      <th className="text-right px-4 py-3 font-semibold">Total ({settings.currencyCode})</th>
                    )}
                    <th className="text-right px-4 py-3 font-semibold">Document Exports</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {slips.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                        {s.slipNumber}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{s.issueDate}</td>
                      <td className="px-4 py-3 text-slate-700">{s.documentType}</td>
                      <td className="px-4 py-3 text-slate-900">
                        {s.clientNumber ? `${s.clientNumber} · ` : ''}
                        {s.clientName || '-'}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{s.sellerName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {s.totalArticles}
                      </td>
                      {settings.enableFinancialFields && (
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                          {s.totalAmount.toFixed(2)}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewSlip(s)}
                            className="px-2.5 py-1 text-xs font-medium text-[#17365D] border border-[#17365D]/30 rounded hover:bg-[#EBF1F8] cursor-pointer"
                          >
                            Preview / Print
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadProtectedFile(
                                `/issue-slips/${s.id}/export/pdf`,
                                `PHIFA_IssueSlip_${s.slipNumber}.pdf`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadProtectedFile(
                                `/issue-slips/${s.id}/export/xlsx`,
                                `PHIFA_IssueSlip_${s.slipNumber}.xlsx`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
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
      )}

      {/* Record Movement Modal */}
      {moveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">Record Stock Movement</h2>
              <button
                type="button"
                onClick={() => setMoveModalOpen(false)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateMovement} className="p-6 space-y-4">
              {moveError && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {moveError}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Product *</label>
                <select
                  required
                  value={moveProductId}
                  onChange={(e) => setMoveProductId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value={0}>Select product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.productCode} — {p.name} (Available: {p.currentStock} {p.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Movement Type *
                  </label>
                  <select
                    value={moveType}
                    onChange={(e) => setMoveType(e.target.value as MovementType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {canEntry && <option value="ENTRY">ENTRY (Stock In)</option>}
                    {canExit && <option value="EXIT">EXIT (Stock Out)</option>}
                    {canAdjust && <option value="ADJUSTMENT">ADJUSTMENT (Authorized)</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Quantity *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="any"
                    value={moveQty}
                    onChange={(e) => setMoveQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              {moveType === 'ADJUSTMENT' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Adjustment Direction
                  </label>
                  <select
                    value={adjustDir}
                    onChange={(e) =>
                      setAdjustDir(e.target.value as 'INCREASE' | 'DECREASE')
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="INCREASE">Increase Stock (+)</option>
                    <option value="DECREASE">Decrease Stock (-)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Reason / Remarks *
                </label>
                <textarea
                  rows={2}
                  required
                  value={moveReason}
                  onChange={(e) => setMoveReason(e.target.value)}
                  placeholder="Required audit reason or document reference..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setMoveModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={moveBusy}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {moveBusy ? 'Saving...' : 'Confirm Movement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Stock Issue / Sales Slip Modal */}
      {slipModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">Create Stock Issue / Sales Slip</h2>
              <button
                type="button"
                onClick={() => setSlipModalOpen(false)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateSlip} className="p-6 space-y-4 overflow-y-auto">
              {slipError && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {slipError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    No Fiche / Slip Number
                  </label>
                  <input
                    type="text"
                    value={slipNumber}
                    onChange={(e) => setSlipNumber(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={slipDate}
                    onChange={(e) => setSlipDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Document Type
                  </label>
                  <select
                    value={slipDocType}
                    onChange={(e) => setSlipDocType(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Stock Issue / Sales Slip">Stock Issue / Sales Slip</option>
                    <option value="Vente Crédit">Vente Crédit</option>
                    <option value="Vente Comptant">Vente Comptant</option>
                    <option value="Internal Stock Issue">Internal Stock Issue</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Number
                  </label>
                  <input
                    type="text"
                    value={clientNumber}
                    onChange={(e) => setClientNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client / Recipient Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Phone
                  </label>
                  <input
                    type="text"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Address
                  </label>
                  <input
                    type="text"
                    value={clientAddress}
                    onChange={(e) => setClientAddress(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Seller / Responsible *
                  </label>
                  <input
                    type="text"
                    required
                    value={sellerName}
                    onChange={(e) => setSellerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Delivery / Tx Status
                  </label>
                  <select
                    value={slipStatus}
                    onChange={(e) => setSlipStatus(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="ISSUED">ISSUED</option>
                    <option value="A LIVRER">A LIVRER</option>
                    <option value="LIVRE">LIVRE</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Depot Type
                  </label>
                  <input
                    type="text"
                    value={depotType}
                    onChange={(e) => setDepotType(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Line Items */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-semibold text-slate-800">Issued Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSlipLines([
                        ...slipLines,
                        {
                          productId: products[0]?.id ?? 0,
                          quantity: '1',
                          unitPrice: String(products[0]?.unitPrice ?? 0),
                        },
                      ])
                    }
                    className="text-xs font-semibold text-[#17365D] hover:underline cursor-pointer"
                  >
                    + Add Line
                  </button>
                </div>
                <div className="space-y-2">
                  {slipLines.map((line, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        value={line.productId}
                        onChange={(e) => {
                          const pid = Number(e.target.value);
                          const found = products.find((p) => p.id === pid);
                          const copy = [...slipLines];
                          copy[idx] = {
                            ...copy[idx],
                            productId: pid,
                            unitPrice: String(found?.unitPrice ?? 0),
                          };
                          setSlipLines(copy);
                        }}
                        className={`${
                          settings.enableFinancialFields ? 'col-span-6' : 'col-span-8'
                        } px-2.5 py-2 text-sm border border-slate-300 rounded-md bg-white`}
                      >
                        <option value={0}>Select product...</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.productCode} — {p.name} (Avail: {p.currentStock})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={line.quantity}
                        onChange={(e) => {
                          const copy = [...slipLines];
                          copy[idx].quantity = e.target.value;
                          setSlipLines(copy);
                        }}
                        placeholder="Qty"
                        className="col-span-2 px-2.5 py-2 text-sm border border-slate-300 rounded-md font-mono"
                      />
                      {settings.enableFinancialFields && (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.unitPrice}
                          onChange={(e) => {
                            const copy = [...slipLines];
                            copy[idx].unitPrice = e.target.value;
                            setSlipLines(copy);
                          }}
                          placeholder="Unit Price"
                          className="col-span-3 px-2.5 py-2 text-sm border border-slate-300 rounded-md font-mono"
                        />
                      )}
                      {slipLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSlipLines(slipLines.filter((_, i) => i !== idx))
                          }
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
                <input
                  type="text"
                  value={slipRemarks}
                  onChange={(e) => setSlipRemarks(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setSlipModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={slipBusy}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {slipBusy ? 'Generating...' : 'Confirm & Issue Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable PHIFA Stock Issue / Sales Slip Preview Modal */}
      {previewSlip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[94vh] flex flex-col print-only-container">
            <div className="px-6 py-3 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-3 no-print">
              <span className="text-sm font-semibold text-slate-800">
                Document Preview — {previewSlip.slipNumber}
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
                      `/issue-slips/${previewSlip.id}/export/pdf`,
                      `PHIFA_IssueSlip_${previewSlip.slipNumber}.pdf`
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
                      `/issue-slips/${previewSlip.id}/export/xlsx`,
                      `PHIFA_IssueSlip_${previewSlip.slipNumber}.xlsx`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSlip(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="p-8 overflow-y-auto space-y-6 bg-white text-slate-900">
              {/* PHIFA Modern Slip Header */}
              <div className="bg-[#17365D] text-white p-5 rounded-md flex flex-col sm:flex-row justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">{settings.companyName}</h2>
                  <p className="text-xs text-slate-200 mt-1">{settings.companyAddress}</p>
                  <p className="text-xs text-slate-200">
                    Tel: {settings.companyPhone} · Email: {settings.companyEmail}
                  </p>
                </div>
                <div className="sm:text-right">
                  <div className="text-sm font-bold uppercase tracking-wide">
                    {previewSlip.documentType}
                  </div>
                  <div className="text-sm font-mono mt-1">
                    No Fiche: {previewSlip.slipNumber}
                  </div>
                  <div className="text-xs text-slate-200 mt-0.5">
                    Branch: {previewSlip.branchName} · Status: {previewSlip.transactionStatus}
                  </div>
                </div>
              </div>

              {/* Client & Transaction Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4 text-sm">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-500 uppercase">
                    Client / Recipient
                  </div>
                  <div>
                    <span className="font-semibold">Client:</span>{' '}
                    <span className="font-mono">{previewSlip.clientNumber || '-'}</span>{' '}
                    {previewSlip.clientName}
                  </div>
                  <div className="text-xs text-slate-600">
                    Address: {previewSlip.clientAddress || '-'}
                  </div>
                  <div className="text-xs text-slate-600">
                    Phone: {previewSlip.clientPhone || '-'}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-500 uppercase">
                    Transaction Info
                  </div>
                  <div>
                    <span className="font-semibold">Date:</span>{' '}
                    <span className="font-mono">{previewSlip.issueDate}</span>
                  </div>
                  <div>
                    <span className="font-semibold">Seller / Responsible:</span>{' '}
                    {previewSlip.sellerName}
                  </div>
                  <div className="text-xs text-slate-600">
                    Depot Type: {previewSlip.depotType || '-'} · Recorded By:{' '}
                    {previewSlip.recordedByName}
                  </div>
                </div>
              </div>

              {/* Item Table */}
              <table className="w-full text-sm border border-slate-200">
                <thead className="bg-[#17365D] text-white text-xs">
                  <tr>
                    <th className="text-left px-3 py-2.5 font-semibold">No Article</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Location</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Description</th>
                    <th className="text-left px-3 py-2.5 font-semibold">Cat</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Quant</th>
                    {previewSlip.showFinancials && (
                      <>
                        <th className="text-right px-3 py-2.5 font-semibold">
                          Prix Unit ({previewSlip.currencyCode})
                        </th>
                        <th className="text-right px-3 py-2.5 font-semibold">
                          Prix Total ({previewSlip.currencyCode})
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {previewSlip.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2.5 font-mono text-xs">{it.productCode}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{it.location || '-'}</td>
                      <td className="px-3 py-2.5">{it.description}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{it.category}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                        {it.quantity}
                      </td>
                      {previewSlip.showFinancials && (
                        <>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {it.unitPrice.toFixed(2)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {it.totalPrice.toFixed(2)}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals & Conditions */}
              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 flex flex-col sm:flex-row justify-between gap-4 text-sm">
                <div>
                  <div>
                    <span className="font-semibold">Total Articles:</span>{' '}
                    <span className="font-mono tabular-nums">{previewSlip.totalArticles}</span>
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    Remarks: {previewSlip.remarks || 'None'}
                  </div>
                </div>
                {previewSlip.showFinancials && (
                  <div className="sm:text-right space-y-1 font-mono tabular-nums">
                    <div>
                      <span className="font-sans font-semibold">Montant Total Facturé:</span>{' '}
                      {previewSlip.currencyCode} {previewSlip.totalAmount.toFixed(2)}
                    </div>
                    <div className="text-base font-bold text-[#17365D]">
                      <span className="font-sans">Balance Due:</span> {previewSlip.currencyCode}{' '}
                      {previewSlip.balanceDue.toFixed(2)}
                    </div>
                  </div>
                )}
              </div>

              <div className="text-xs text-slate-600 border-t border-slate-200 pt-3">
                <strong>Conditions:</strong> {settings.returnPolicyText}
              </div>

              <div className="grid grid-cols-2 gap-12 pt-8 text-xs text-slate-600">
                <div className="border-t border-slate-400 pt-2">
                  Prepared / Seller Signature
                </div>
                <div className="border-t border-slate-400 pt-2 text-right">
                  Client / Recipient Validation & Stamp
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Controlled Reversal Confirmation */}
      <ConfirmDialog
        open={Boolean(reverseTarget)}
        title={`Reverse Movement ${reverseTarget?.reference}?`}
        message={`This preserves ${reverseTarget?.reference} in history and creates a new offsetting adjustment entry for ${reverseTarget?.productCode}.`}
        confirmLabel="Confirm Reversal"
        danger
        busy={reverseBusy}
        onConfirm={handleReverseMovement}
        onCancel={() => setReverseTarget(null)}
      >
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Reversal Reason *
          </label>
          <input
            type="text"
            required
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
            placeholder="Explain why this movement is being reversed..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
