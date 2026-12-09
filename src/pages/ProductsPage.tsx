import React, { useEffect, useState } from 'react';
import { Edit2, Eye, Plus, Power, Search, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StatusLabel, stockStatusProps } from '../components/StatusLabel.tsx';
import { AuthUser, Product, StockMovement } from '../shared/types.ts';

interface ProductsPageProps {
  user: AuthUser;
  currencyCode: string;
  initialFilter?: Record<string, string>;
  onRefreshNotifications: () => void;
}

export function ProductsPage({
  user,
  currencyCode,
  initialFilter,
  onRefreshNotifications,
}: ProductsPageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState(initialFilter?.search ?? '');
  const [category, setCategory] = useState('all');
  const [statusFilter, setStatusFilter] = useState(initialFilter?.status ?? 'active');
  const [healthFilter, setHealthFilter] = useState(initialFilter?.health ?? 'all');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [detailProduct, setDetailProduct] = useState<{
    product: Product;
    movements: Array<Record<string, unknown>>;
  } | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<{
    mode: 'toggle' | 'delete';
    product: Product;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Form fields
  const [productCode, setProductCode] = useState('');
  const [name, setName] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [unit, setUnit] = useState('');
  const [initialStock, setInitialStock] = useState('0');
  const [minThreshold, setMinThreshold] = useState('10');
  const [criticalThreshold, setCriticalThreshold] = useState('3');
  const [storageLocation, setStorageLocation] = useState('');
  const [unitPrice, setUnitPrice] = useState('0');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const canManage =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('products.manage');
  const canDeactivate =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('products.deactivate');

  const fetchProducts = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        search,
        category,
        status: statusFilter,
        health: healthFilter,
      });
      const res = await apiRequest<{ products: Product[]; categories: string[] }>(
        `/products?${qs.toString()}`
      );
      setProducts(res.products);
      setCategories(res.categories);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load products.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProducts();
  }, [search, category, statusFilter, healthFilter]);

  useEffect(() => {
    if (initialFilter) {
      if (initialFilter.search !== undefined) setSearch(initialFilter.search);
      if (initialFilter.status !== undefined) setStatusFilter(initialFilter.status);
      if (initialFilter.health !== undefined) setHealthFilter(initialFilter.health);
    }
  }, [initialFilter]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setProductCode('');
    setName('');
    setFormCategory('');
    setUnit('Unit');
    setInitialStock('0');
    setMinThreshold('10');
    setCriticalThreshold('3');
    setStorageLocation('');
    setUnitPrice('0');
    setDescription('');
    setFormError('');
    setFormModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setProductCode(p.productCode);
    setName(p.name);
    setFormCategory(p.category);
    setUnit(p.unit);
    setInitialStock(String(p.currentStock));
    setMinThreshold(String(p.minThreshold));
    setCriticalThreshold(String(p.criticalThreshold));
    setStorageLocation(p.storageLocation);
    setUnitPrice(String(p.unitPrice));
    setDescription(p.description);
    setFormError('');
    setFormModalOpen(true);
  };

  const openDetails = async (id: number) => {
    try {
      const res = await apiRequest<{
        product: Product;
        movements: Array<Record<string, unknown>>;
      }>(`/products/${id}`);
      setDetailProduct(res);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load product details.',
      });
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editingProduct) {
        await apiRequest(`/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            productCode,
            name,
            category: formCategory,
            unit,
            minThreshold: Number(minThreshold),
            criticalThreshold: Number(criticalThreshold),
            storageLocation,
            unitPrice: Number(unitPrice),
            description,
          }),
        });
        setBanner({ type: 'success', text: `Product ${productCode.toUpperCase()} updated.` });
      } else {
        await apiRequest('/products', {
          method: 'POST',
          body: JSON.stringify({
            productCode,
            name,
            category: formCategory,
            unit,
            initialStock: Number(initialStock),
            minThreshold: Number(minThreshold),
            criticalThreshold: Number(criticalThreshold),
            storageLocation,
            unitPrice: Number(unitPrice),
            description,
          }),
        });
        setBanner({ type: 'success', text: `Product ${productCode.toUpperCase()} created.` });
      }
      setFormModalOpen(false);
      await fetchProducts();
      onRefreshNotifications();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const executeConfirmAction = async () => {
    if (!confirmTarget) return;
    setConfirmBusy(true);
    try {
      if (confirmTarget.mode === 'toggle') {
        const nextActive = !confirmTarget.product.isActive;
        await apiRequest(`/products/${confirmTarget.product.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: nextActive }),
        });
        setBanner({
          type: 'success',
          text: `${confirmTarget.product.productCode} ${nextActive ? 'reactivated' : 'deactivated'}.`,
        });
      } else {
        await apiRequest(`/products/${confirmTarget.product.id}`, {
          method: 'DELETE',
        });
        setBanner({
          type: 'success',
          text: `${confirmTarget.product.productCode} permanently deleted.`,
        });
      }
      setConfirmTarget(null);
      await fetchProducts();
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Action failed.',
      });
      setConfirmTarget(null);
    } finally {
      setConfirmBusy(false);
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

      {/* Filter & Action Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, or location..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#17365D]"
            />
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            aria-label="Filter by category"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            aria-label="Filter by active status"
          >
            <option value="active">Active Only</option>
            <option value="inactive">Inactive Only</option>
            <option value="all">All Statuses</option>
          </select>

          <select
            value={healthFilter}
            onChange={(e) => setHealthFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            aria-label="Filter by stock health"
          >
            <option value="all">All Stock Levels</option>
            <option value="NORMAL">Normal</option>
            <option value="LOW">Low Stock</option>
            <option value="CRITICAL">Critical Stock</option>
            <option value="OUT_OF_STOCK">Out of Stock</option>
          </select>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Product</span>
          </button>
        )}
      </div>

      {/* Products Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-slate-500">Loading product catalog...</div>
        ) : products.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">No products match the current filters.</p>
            {canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-3 px-4 py-2 text-sm font-medium text-white bg-[#17365D] rounded-md cursor-pointer"
              >
                Create Product
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Code</th>
                  <th className="text-left px-4 py-3 font-semibold">Product Name</th>
                  <th className="text-left px-4 py-3 font-semibold">Category</th>
                  <th className="text-left px-4 py-3 font-semibold">Location</th>
                  <th className="text-right px-4 py-3 font-semibold">Available</th>
                  <th className="text-right px-4 py-3 font-semibold">Min / Crit</th>
                  <th className="text-left px-4 py-3 font-semibold">Stock Status</th>
                  <th className="text-left px-4 py-3 font-semibold">Record</th>
                  <th className="text-right px-4 py-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {products.map((p) => {
                  const st = stockStatusProps(p.stockStatus);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                        {p.productCode}
                      </td>
                      <td className="px-4 py-3 text-slate-900 font-medium">
                        {p.name}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{p.category}</td>
                      <td className="px-4 py-3 text-slate-600">{p.storageLocation || '-'}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {p.currentStock} {p.unit}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {p.minThreshold} / {p.criticalThreshold}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel label={st.label} tone={st.tone} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {p.isActive ? 'Active' : 'Inactive'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetails(p.id)}
                            title="View details & history"
                            className="p-1.5 text-slate-600 hover:text-[#17365D] hover:bg-slate-100 rounded cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              title="Edit product"
                              className="p-1.5 text-slate-600 hover:text-[#17365D] hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canDeactivate && (
                            <button
                              type="button"
                              onClick={() => setConfirmTarget({ mode: 'toggle', product: p })}
                              title={p.isActive ? 'Deactivate product' : 'Reactivate product'}
                              className="p-1.5 text-slate-600 hover:text-[#9A6F0F] hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Power className="w-4 h-4" />
                            </button>
                          )}
                          {canDeactivate && !p.hasTransactions && (
                            <button
                              type="button"
                              onClick={() => setConfirmTarget({ mode: 'delete', product: p })}
                              title="Delete unused product"
                              className="p-1.5 text-slate-600 hover:text-[#C84B4B] hover:bg-slate-100 rounded cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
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

      {/* Create / Edit Modal */}
      {formModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">
                {editingProduct ? `Edit Product — ${editingProduct.productCode}` : 'Create New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="p-6 space-y-4 overflow-y-auto">
              {formError && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Product Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={productCode}
                    onChange={(e) => setProductCode(e.target.value)}
                    placeholder="e.g. MIX-GAL-01"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Category *
                  </label>
                  <input
                    type="text"
                    required
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    placeholder="e.g. Paints, Filters, Hardware"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Unit of Measurement *
                  </label>
                  <input
                    type="text"
                    required
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="e.g. Unit, Box, Gal, Kg"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                {!editingProduct && (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Opening Stock Quantity
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={initialStock}
                      onChange={(e) => setInitialStock(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Storage Location
                  </label>
                  <input
                    type="text"
                    value={storageLocation}
                    onChange={(e) => setStorageLocation(e.target.value)}
                    placeholder="e.g. Depot A / Rack 3"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Minimum Stock Threshold
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={minThreshold}
                    onChange={(e) => setMinThreshold(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Critical Stock Threshold
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={criticalThreshold}
                    onChange={(e) => setCriticalThreshold(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Reference Unit Price ({currencyCode})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Description (Optional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {editingProduct && (
                <p className="text-xs text-slate-500">
                  Note: Available stock ({editingProduct.currentStock} {editingProduct.unit}) is calculated from stock movements and receptions and cannot be edited directly here.
                </p>
              )}

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setFormModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Product Detail Modal */}
      {detailProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">
                  {detailProduct.product.productCode} — {detailProduct.product.name}
                </h2>
                <p className="text-xs text-slate-200 mt-0.5">
                  {detailProduct.product.category} · Created {detailProduct.product.createdAt.slice(0, 10)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailProduct(null)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-6 space-y-5 overflow-y-auto">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4">
                <div>
                  <div className="text-xs text-slate-500">Current Stock</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {detailProduct.product.currentStock} {detailProduct.product.unit}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Min / Critical</div>
                  <div className="text-sm font-mono tabular-nums text-slate-800 mt-1">
                    {detailProduct.product.minThreshold} / {detailProduct.product.criticalThreshold}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Storage Location</div>
                  <div className="text-sm text-slate-800 mt-1">
                    {detailProduct.product.storageLocation || '-'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Status</div>
                  <div className="mt-1">
                    <StatusLabel
                      {...stockStatusProps(detailProduct.product.stockStatus)}
                    />
                  </div>
                </div>
              </div>

              {detailProduct.product.description && (
                <p className="text-sm text-slate-600">{detailProduct.product.description}</p>
              )}

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">
                  Movement History ({detailProduct.movements.length})
                </h3>
                {detailProduct.movements.length === 0 ? (
                  <p className="text-sm text-slate-500">No historical movements for this product.</p>
                ) : (
                  <div className="border border-slate-200 rounded-md overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="text-left px-3 py-2 font-semibold">Ref</th>
                          <th className="text-left px-3 py-2 font-semibold">Date</th>
                          <th className="text-left px-3 py-2 font-semibold">Type</th>
                          <th className="text-right px-3 py-2 font-semibold">Delta</th>
                          <th className="text-right px-3 py-2 font-semibold">Balance</th>
                          <th className="text-left px-3 py-2 font-semibold">User</th>
                          <th className="text-left px-3 py-2 font-semibold">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {detailProduct.movements.map((m) => (
                          <tr key={Number(m.id)}>
                            <td className="px-3 py-2 font-mono">{String(m.reference)}</td>
                            <td className="px-3 py-2 font-mono">
                              {String(m.created_at).slice(0, 16).replace('T', ' ')}
                            </td>
                            <td className="px-3 py-2">{String(m.movement_type)}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                              {Number(m.quantity_delta) >= 0
                                ? `+${Number(m.quantity_delta)}`
                                : Number(m.quantity_delta)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {Number(m.resulting_stock)}
                            </td>
                            <td className="px-3 py-2">{String(m.recorded_by_name)}</td>
                            <td className="px-3 py-2 text-slate-600">{String(m.reason ?? '')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title={
          confirmTarget?.mode === 'delete'
            ? `Delete ${confirmTarget.product.productCode}?`
            : confirmTarget?.product.isActive
              ? `Deactivate ${confirmTarget?.product.productCode}?`
              : `Reactivate ${confirmTarget?.product.productCode}?`
        }
        message={
          confirmTarget?.mode === 'delete'
            ? 'This product has no historical transactions and will be permanently deleted.'
            : confirmTarget?.product.isActive
              ? 'Deactivating preserves all historical movements and prevents new transactions on this item.'
              : 'Reactivating allows this product to be used in new orders and stock movements.'
        }
        confirmLabel={
          confirmTarget?.mode === 'delete'
            ? 'Delete Permanently'
            : confirmTarget?.product.isActive
              ? 'Deactivate'
              : 'Reactivate'
        }
        danger={confirmTarget?.mode === 'delete' || Boolean(confirmTarget?.product.isActive)}
        busy={confirmBusy}
        onConfirm={executeConfirmAction}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
