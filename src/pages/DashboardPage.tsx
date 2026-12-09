import { useEffect, useState } from 'react';
import { ArrowRight, Database } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import { NavPage } from '../components/Layout.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import { AuthUser } from '../shared/types.ts';

interface DashboardData {
  kpis: {
    activeProducts: number;
    totalAvailableStock: number;
    lowStockCount: number;
    criticalStockCount: number;
    outOfStockCount: number;
    pendingPos: number;
    partialPos: number;
    overduePos: number;
  };
  recentMovements: Array<{
    id: number;
    reference: string;
    movement_type: string;
    quantity_delta: number;
    created_at: string;
    product_code: string;
    product_name: string;
    unit: string;
    recorded_by_name: string;
    is_sample: number;
  }>;
  recentReceptions: Array<{
    id: number;
    reception_sheet_number: string;
    reception_date: string;
    qty_received: number;
    qty_remaining: number;
    received_by: string;
    po_reference: string;
    product_code: string;
    product_name: string;
    unit: string;
    recorded_by_name: string;
    is_sample: number;
  }>;
  mostRequested: Array<{
    product_id: number;
    product_code: string;
    product_name: string;
    unit: string;
    total_issued: number;
    exit_transactions: number;
  }>;
  activeNotifications: Array<{
    id: number;
    severity: string;
    title: string;
    message: string;
    entity_type: string;
    entity_reference: string;
  }>;
  hasSampleData: boolean;
  days: number;
}

interface DashboardPageProps {
  user: AuthUser;
  onNavigateFiltered: (
    page: NavPage,
    filter?: Record<string, string>
  ) => void;
  onRefreshNotifications: () => void;
}

export function DashboardPage({
  user,
  onNavigateFiltered,
  onRefreshNotifications,
}: DashboardPageProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [days, setDays] = useState<number>(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sampleBusy, setSampleBusy] = useState(false);

  const loadDashboard = async (periodDays = days) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<DashboardData>(`/dashboard?days=${periodDays}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard(days);
  }, [days]);

  const handleLoadSample = async () => {
    setSampleBusy(true);
    try {
      await apiRequest('/sample-data/load', { method: 'POST' });
      await loadDashboard(days);
      onRefreshNotifications();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sample data.');
    } finally {
      setSampleBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 bg-[#C84B4B]/10 border border-[#C84B4B]/30 text-[#C84B4B] rounded-lg text-sm">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const canManageSettings =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('settings.manage');

  const kpiCards = [
    {
      label: 'Active Products',
      value: data.kpis.activeProducts,
      tone: 'text-[#17365D]',
      actionLabel: 'View Catalog',
      onClick: () => onNavigateFiltered('products', { status: 'active', health: 'all' }),
    },
    {
      label: 'Total Available Stock',
      value: data.kpis.totalAvailableStock,
      tone: 'text-[#17365D]',
      actionLabel: 'View Inventory',
      onClick: () => onNavigateFiltered('products', { status: 'active', health: 'all' }),
    },
    {
      label: 'Low Stock Products',
      value: data.kpis.lowStockCount,
      tone: data.kpis.lowStockCount > 0 ? 'text-[#9A6F0F]' : 'text-slate-900',
      actionLabel: 'Filter Low Stock',
      onClick: () => onNavigateFiltered('products', { status: 'active', health: 'LOW' }),
    },
    {
      label: 'Critical Stock Products',
      value: data.kpis.criticalStockCount,
      tone: data.kpis.criticalStockCount > 0 ? 'text-[#C84B4B]' : 'text-slate-900',
      actionLabel: 'Filter Critical',
      onClick: () => onNavigateFiltered('products', { status: 'active', health: 'CRITICAL' }),
    },
    {
      label: 'Out-of-Stock Products',
      value: data.kpis.outOfStockCount,
      tone: data.kpis.outOfStockCount > 0 ? 'text-[#C84B4B]' : 'text-slate-900',
      actionLabel: 'Filter Out of Stock',
      onClick: () =>
        onNavigateFiltered('products', { status: 'active', health: 'OUT_OF_STOCK' }),
    },
    {
      label: 'Pending Purchase Orders',
      value: data.kpis.pendingPos,
      tone: 'text-[#17365D]',
      actionLabel: 'View Pending POs',
      onClick: () => onNavigateFiltered('purchase-orders', { status: 'Pending' }),
    },
    {
      label: 'Partially Received Orders',
      value: data.kpis.partialPos,
      tone: data.kpis.partialPos > 0 ? 'text-[#9A6F0F]' : 'text-slate-900',
      actionLabel: 'View Partial POs',
      onClick: () =>
        onNavigateFiltered('purchase-orders', { status: 'Partially Received' }),
    },
    {
      label: 'Overdue Purchase Orders',
      value: data.kpis.overduePos,
      tone: data.kpis.overduePos > 0 ? 'text-[#C84B4B]' : 'text-slate-900',
      actionLabel: 'View Overdue POs',
      onClick: () => onNavigateFiltered('purchase-orders', { overdue: 'true' }),
    },
  ];

  return (
    <div className="space-y-6">
      {data.kpis.activeProducts === 0 && canManageSettings && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Clean Production Database Ready
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              No products have been entered yet. Start adding real PHIFA products, or load the clearly labeled [SAMPLE] test dataset to evaluate workflows.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateFiltered('products')}
              className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer whitespace-nowrap"
            >
              Add First Product
            </button>
            <button
              type="button"
              disabled={sampleBusy}
              onClick={handleLoadSample}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Database className="w-4 h-4" />
              <span>{sampleBusy ? 'Loading...' : 'Load Sample Test Data'}</span>
            </button>
          </div>
        </div>
      )}

      {data.hasSampleData && (
        <div className="bg-[#D6A32C]/15 border border-[#D6A32C]/40 rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-sm text-[#7A5608]">
          <span>
            <strong>Sample Test Dataset Active:</strong> Records prefixed with [SAMPLE] are for testing only and can be cleared anytime in Settings.
          </span>
          {canManageSettings && (
            <button
              type="button"
              onClick={() => onNavigateFiltered('settings')}
              className="font-semibold underline whitespace-nowrap cursor-pointer"
            >
              Manage in Settings
            </button>
          )}
        </div>
      )}

      {/* KPI Grid */}
      <section aria-label="Inventory key indicators">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {kpiCards.map((card) => (
            <button
              key={card.label}
              type="button"
              onClick={card.onClick}
              className="text-left bg-white border border-slate-200 rounded-lg p-4 hover:border-[#17365D]/50 transition-colors cursor-pointer group"
            >
              <div className="text-xs font-medium text-slate-500">{card.label}</div>
              <div className={`mt-2 text-2xl font-bold tabular-nums font-mono ${card.tone}`}>
                {card.value.toLocaleString()}
              </div>
              <div className="mt-3 flex items-center gap-1 text-xs font-medium text-[#17365D] group-hover:underline">
                <span>{card.actionLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Active Alerts & Most Requested */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              Active Stock & Order Alerts ({data.activeNotifications.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigateFiltered('notifications')}
              className="text-xs font-semibold text-[#17365D] hover:underline cursor-pointer"
            >
              View All
            </button>
          </div>
          {data.activeNotifications.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No active stock or purchase order alerts.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-80 overflow-y-auto">
              {data.activeNotifications.slice(0, 6).map((n) => (
                <div key={n.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusLabel
                        label={n.severity === 'CRITICAL' ? 'Critical' : 'Warning'}
                        tone={n.severity === 'CRITICAL' ? 'danger' : 'warning'}
                      />
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {n.title}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onNavigateFiltered(
                        n.entity_type === 'PRODUCT' ? 'products' : 'purchase-orders',
                        { search: n.entity_reference }
                      )
                    }
                    className="text-xs font-medium text-[#17365D] hover:underline shrink-0 cursor-pointer"
                  >
                    Inspect
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              Top 10 Most Requested Products
            </h2>
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              aria-label="Most requested period"
              className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded bg-white text-slate-700"
            >
              <option value={7}>Last 7 Days</option>
              <option value={30}>Last 30 Days</option>
              <option value={90}>Last 90 Days</option>
              <option value={365}>Last 365 Days</option>
            </select>
          </div>
          {data.mostRequested.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No stock exit transactions recorded in the selected {days}-day window.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Code</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Issued</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Exits</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.mostRequested.map((item) => (
                    <tr key={item.product_id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-xs text-slate-700">
                        {item.product_code}
                      </td>
                      <td className="px-4 py-2 text-slate-900">{item.product_name}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {item.total_issued} {item.unit}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600">
                        {item.exit_transactions}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Recent Movements & Recent Receptions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent Stock Movements</h2>
            <button
              type="button"
              onClick={() => onNavigateFiltered('movements')}
              className="text-xs font-semibold text-[#17365D] hover:underline cursor-pointer"
            >
              Open Movements
            </button>
          </div>
          {data.recentMovements.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No stock movements recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Ref</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Type</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Qty</th>
                    <th className="text-left px-4 py-2.5 font-semibold">User</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.recentMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-xs text-slate-700">{m.reference}</td>
                      <td className="px-4 py-2 text-slate-900 truncate max-w-[180px]">
                        {m.product_code} · {m.product_name}
                      </td>
                      <td className="px-4 py-2">
                        <StatusLabel
                          label={m.movement_type}
                          tone={
                            m.movement_type === 'ENTRY'
                              ? 'success'
                              : m.movement_type === 'EXIT'
                                ? 'info'
                                : 'warning'
                          }
                        />
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">
                        {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                      </td>
                      <td className="px-4 py-2 text-xs text-slate-600">{m.recorded_by_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent Receptions</h2>
            <button
              type="button"
              onClick={() => onNavigateFiltered('receptions')}
              className="text-xs font-semibold text-[#17365D] hover:underline cursor-pointer"
            >
              Open Receptions
            </button>
          </div>
          {data.recentReceptions.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No receptions recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-semibold">Sheet No</th>
                    <th className="text-left px-4 py-2.5 font-semibold">PO Ref</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Received</th>
                    <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.recentReceptions.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-xs text-slate-700">
                        {r.reception_sheet_number}
                      </td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-700">
                        {r.po_reference}
                      </td>
                      <td className="px-4 py-2 text-slate-900 truncate max-w-[160px]">
                        {r.product_code}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-[#39865A]">
                        +{r.qty_received} {r.unit}
                      </td>
                      <td className="px-4 py-2 font-mono text-xs text-slate-600">
                        {r.reception_date}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
