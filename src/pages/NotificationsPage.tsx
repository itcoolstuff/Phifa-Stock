import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import { NavPage } from '../components/Layout.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import { StockNotification } from '../shared/types.ts';

interface NotificationsPageProps {
  onNavigateFiltered: (page: NavPage, filter?: Record<string, string>) => void;
  onSyncCount: (count: number) => void;
}

export function NotificationsPage({
  onNavigateFiltered,
  onSyncCount,
}: NotificationsPageProps) {
  const [active, setActive] = useState<StockNotification[]>([]);
  const [resolved, setResolved] = useState<StockNotification[]>([]);
  const [tab, setTab] = useState<'active' | 'resolved'>('active');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        active: Array<Record<string, unknown>>;
        resolved: Array<Record<string, unknown>>;
      }>('/notifications');

      const mapRow = (r: Record<string, unknown>): StockNotification => ({
        id: Number(r.id),
        alertKey: String(r.alert_key),
        alertType: r.alert_type as StockNotification['alertType'],
        severity: r.severity as StockNotification['severity'],
        title: String(r.title),
        message: String(r.message),
        entityType: r.entity_type as StockNotification['entityType'],
        entityId: Number(r.entity_id),
        entityReference: String(r.entity_reference),
        isResolved: Number(r.is_resolved) === 1,
        createdAt: String(r.created_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      });

      const activeMapped = res.active.map(mapRow);
      setActive(activeMapped);
      setResolved(res.resolved.map(mapRow));
      onSyncCount(activeMapped.length);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const list = tab === 'active' ? active : resolved;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
              tab === 'active' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Active Alerts ({active.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('resolved')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
              tab === 'resolved' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Resolved History ({resolved.length})
          </button>
        </div>

        <button
          type="button"
          onClick={load}
          className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
        >
          Refresh Alerts
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-slate-500">Checking stock & purchase order alerts...</div>
        ) : list.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {tab === 'active'
              ? 'All stock thresholds and purchase order deliveries are currently healthy.'
              : 'No resolved alert history yet.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {list.map((n) => (
              <div
                key={n.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <StatusLabel
                      label={
                        n.isResolved
                          ? 'Resolved'
                          : n.severity === 'CRITICAL'
                            ? 'Critical'
                            : 'Warning'
                      }
                      tone={
                        n.isResolved
                          ? 'success'
                          : n.severity === 'CRITICAL'
                            ? 'danger'
                            : 'warning'
                      }
                    />
                    <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                  </div>
                  <p className="text-sm text-slate-600">{n.message}</p>
                  <div className="text-xs text-slate-400 font-mono">
                    Raised: {n.createdAt.slice(0, 16).replace('T', ' ')}
                    {n.resolvedAt && ` · Resolved: ${n.resolvedAt.slice(0, 16).replace('T', ' ')}`}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onNavigateFiltered(
                      n.entityType === 'PRODUCT' ? 'products' : 'purchase-orders',
                      { search: n.entityReference }
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#17365D] border border-[#17365D]/30 rounded hover:bg-[#EBF1F8] shrink-0 cursor-pointer"
                >
                  <span>Open {n.entityReference}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
