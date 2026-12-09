import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client.ts';
import { AuthUser, Product } from '../shared/types.ts';

type ReportType =
  | 'inventory'
  | 'movements'
  | 'receptions'
  | 'purchase-orders'
  | 'low-critical'
  | 'most-requested'
  | 'audit'
  | 'adjustments';

const REPORT_TABS: Array<{ id: ReportType; label: string }> = [
  { id: 'inventory', label: 'A. Inventory' },
  { id: 'movements', label: 'B. Stock Movements' },
  { id: 'receptions', label: 'C. Receptions' },
  { id: 'purchase-orders', label: 'D. Purchase Orders' },
  { id: 'low-critical', label: 'E. Low & Critical Stock' },
  { id: 'most-requested', label: 'F. Most Requested' },
  { id: 'audit', label: 'G. User Activity & Audit' },
  { id: 'adjustments', label: 'H. Stock Adjustments' },
];

interface ReportData {
  title: string;
  subtitle: string;
  periodLabel: string;
  generatedBy: string;
  generatedAt: string;
  columns: Array<{ key: string; header: string; align?: 'left' | 'right' | 'center' }>;
  rows: Array<Record<string, string | number | boolean | null>>;
  summaryPairs?: Array<{ label: string; value: string | number }>;
}

export function ReportsPage({ user }: { user: AuthUser }) {
  const [reportType, setReportType] = useState<ReportType>('inventory');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([]);

  // Filters
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [productId, setProductId] = useState('0');
  const [category, setCategory] = useState('all');
  const [movementType, setMovementType] = useState('all');
  const [status, setStatus] = useState('all');
  const [receptionSheetNumber, setReceptionSheetNumber] = useState('');
  const [poReference, setPoReference] = useState('');
  const [days, setDays] = useState('30');

  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);

  const canExport =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('reports.export');

  useEffect(() => {
    apiRequest<{ products: Product[]; categories: string[] }>('/products?status=all')
      .then((res) => {
        setProducts(res.products);
        setCategories(res.categories);
      })
      .catch(() => {});
  }, []);

  const buildQueryString = () => {
    const qs = new URLSearchParams();
    if (dateFrom) qs.set('dateFrom', dateFrom);
    if (dateTo) qs.set('dateTo', dateTo);
    if (productId !== '0') qs.set('productId', productId);
    if (category !== 'all') qs.set('category', category);
    if (movementType !== 'all') qs.set('movementType', movementType);
    if (status !== 'all') qs.set('status', status);
    if (receptionSheetNumber) qs.set('receptionSheetNumber', receptionSheetNumber);
    if (poReference) qs.set('poReference', poReference);
    if (days) qs.set('days', days);
    return qs.toString();
  };

  const fetchReport = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ report: ReportData }>(
        `/reports/${reportType}?${buildQueryString()}`
      );
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [
    reportType,
    dateFrom,
    dateTo,
    productId,
    category,
    movementType,
    status,
    receptionSheetNumber,
    poReference,
    days,
  ]);

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setExporting(format);
    setError('');
    try {
      await downloadProtectedFile(
        `/reports/${reportType}/export/${format}?${buildQueryString()}`,
        `PHIFA_${reportType}.${format}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Report Selector Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-2 flex flex-wrap gap-1.5">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setReportType(t.id)}
            className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md cursor-pointer transition-colors ${
              reportType === t.id
                ? 'bg-[#17365D] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:flex lg:flex-wrap items-end gap-3 flex-1">
          {['movements', 'receptions', 'purchase-orders', 'most-requested', 'audit', 'adjustments'].includes(
            reportType
          ) && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">To Date</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </>
          )}

          {['inventory', 'movements', 'receptions', 'adjustments'].includes(reportType) && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Product</label>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white max-w-[200px]"
              >
                <option value="0">All Products</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.productCode} — {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {reportType === 'inventory' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}

          {reportType === 'movements' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Type</label>
              <select
                value={movementType}
                onChange={(e) => setMovementType(e.target.value)}
                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="all">All Types</option>
                <option value="ENTRY">ENTRY</option>
                <option value="EXIT">EXIT</option>
                <option value="ADJUSTMENT">ADJUSTMENT</option>
              </select>
            </div>
          )}

          {(reportType === 'inventory' || reportType === 'purchase-orders') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="all">All Statuses</option>
                {reportType === 'inventory' ? (
                  <>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </>
                ) : (
                  <>
                    <option value="Pending">Pending</option>
                    <option value="Partially Received">Partially Received</option>
                    <option value="Completed">Completed</option>
                    <option value="Cancelled">Cancelled</option>
                  </>
                )}
              </select>
            </div>
          )}

          {reportType === 'receptions' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Reception Sheet No
              </label>
              <input
                type="text"
                value={receptionSheetNumber}
                onChange={(e) => setReceptionSheetNumber(e.target.value)}
                placeholder="Sheet no..."
                className="w-36 px-2.5 py-1.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
          )}

          {(reportType === 'receptions' || reportType === 'purchase-orders') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                PO Reference
              </label>
              <input
                type="text"
                value={poReference}
                onChange={(e) => setPoReference(e.target.value)}
                placeholder="PO ref..."
                className="w-36 px-2.5 py-1.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
          )}

          {reportType === 'most-requested' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Period</label>
              <select
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="7">Last 7 Days</option>
                <option value="30">Last 30 Days</option>
                <option value="90">Last 90 Days</option>
                <option value="365">Last 365 Days</option>
              </select>
            </div>
          )}
        </div>

        {canExport && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={exporting !== null || !report || report.rows.length === 0}
              onClick={() => handleExport('xlsx')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-[#39865A] hover:bg-[#2e6e49] rounded-md cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{exporting === 'xlsx' ? 'Exporting...' : 'Export Excel (.xlsx)'}</span>
            </button>
            <button
              type="button"
              disabled={exporting !== null || !report || report.rows.length === 0}
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-4 h-4" />
              <span>{exporting === 'pdf' ? 'Exporting...' : 'Export PDF (.pdf)'}</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 bg-[#C84B4B]/10 border border-[#C84B4B]/30 text-[#C84B4B] rounded-lg text-sm">
          {error}
        </div>
      )}

      {/* Report Data Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {report && (
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <div>
              <h2 className="text-base font-semibold text-slate-900">{report.title}</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {report.subtitle} · Period: {report.periodLabel}
              </p>
            </div>
            {report.summaryPairs && (
              <div className="flex flex-wrap items-center gap-4 text-xs">
                {report.summaryPairs.map((pair) => (
                  <div key={pair.label} className="text-slate-700">
                    <span className="text-slate-500">{pair.label}:</span>{' '}
                    <span className="font-mono font-bold text-slate-900">{pair.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="p-8 text-sm text-slate-500">Generating report...</div>
        ) : !report || report.rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No records match the selected filters. Export is disabled for empty datasets.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  {report.columns.map((col) => (
                    <th
                      key={col.key}
                      className={`px-4 py-3 font-semibold ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {report.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {report.columns.map((col) => {
                      const val = row[col.key];
                      return (
                        <td
                          key={col.key}
                          className={`px-4 py-2.5 ${
                            col.align === 'right'
                              ? 'text-right font-mono tabular-nums'
                              : 'text-left text-slate-800'
                          }`}
                        >
                          {val === null || val === undefined ? '-' : String(val)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
