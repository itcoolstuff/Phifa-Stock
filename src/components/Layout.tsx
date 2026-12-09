import React, { useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  ClipboardCheck,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingCart,
  Users,
  X,
} from 'lucide-react';
import { AuthUser, PermissionKey } from '../shared/types.ts';

export type NavPage =
  | 'dashboard'
  | 'products'
  | 'movements'
  | 'purchase-orders'
  | 'receptions'
  | 'reports'
  | 'notifications'
  | 'users'
  | 'settings';

interface NavItem {
  id: NavPage;
  label: string;
  permission?: PermissionKey;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', permission: 'dashboard.view', icon: LayoutDashboard },
  { id: 'products', label: 'Products', permission: 'products.view', icon: Package },
  { id: 'movements', label: 'Stock Movements', permission: 'movements.view', icon: ArrowLeftRight },
  { id: 'purchase-orders', label: 'Purchase Orders', permission: 'po.view', icon: ShoppingCart },
  { id: 'receptions', label: 'Receptions', permission: 'receptions.view', icon: ClipboardCheck },
  { id: 'reports', label: 'Reports & Analytics', permission: 'reports.view', icon: BarChart3 },
  { id: 'notifications', label: 'Notifications', permission: 'notifications.view', icon: Bell },
  { id: 'users', label: 'Users & Permissions', permission: 'users.manage', icon: Users },
  { id: 'settings', label: 'Settings', permission: 'settings.manage', icon: Settings },
];

interface LayoutProps {
  user: AuthUser;
  companyName: string;
  activePage: NavPage;
  pageTitle: string;
  notificationCount: number;
  onNavigate: (page: NavPage) => void;
  onLogout: () => void;
  topAction?: React.ReactNode;
  children: React.ReactNode;
}

export function Layout({
  user,
  companyName,
  activePage,
  pageTitle,
  notificationCount,
  onNavigate,
  onLogout,
  topAction,
  children,
}: LayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const hasPerm = (perm?: PermissionKey) => {
    if (!perm) return true;
    if (user.roleKey === 'SUPER_USER_IT') return true;
    return user.permissions.includes(perm);
  };

  const visibleNav = NAV_ITEMS.filter((item) => hasPerm(item.permission));

  const renderNavLinks = (closeOnSelect: boolean) => (
    <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
      {visibleNav.map((item) => {
        const Icon = item.icon;
        const isActive = activePage === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              onNavigate(item.id);
              if (closeOnSelect) setMobileMenuOpen(false);
            }}
            className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-md transition-colors cursor-pointer ${
              isActive
                ? 'bg-white text-[#17365D]'
                : 'text-slate-100 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </span>
            {item.id === 'notifications' && notificationCount > 0 && (
              <span
                className={`ml-2 px-2 py-0.5 text-xs font-semibold rounded tabular-nums ${
                  isActive
                    ? 'bg-[#C84B4B] text-white'
                    : 'bg-[#D6A32C] text-slate-950'
                }`}
              >
                {notificationCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6F9] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-[#17365D] text-white shrink-0 no-print">
        <div className="h-16 px-5 flex items-center border-b border-white/15">
          <div className="min-w-0">
            <div className="text-lg font-bold tracking-tight text-white truncate">
              {companyName}
            </div>
            <div className="text-xs text-slate-300 truncate">Stock Management</div>
          </div>
        </div>

        {renderNavLinks(false)}

        <div className="p-4 border-t border-white/15">
          <div className="text-sm font-semibold text-white truncate">{user.fullName}</div>
          <div className="text-xs text-slate-300 truncate">{user.roleName}</div>
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-white/10 hover:bg-white/20 rounded-md transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#17365D] text-white flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-white/15">
              <span className="text-lg font-bold text-white truncate">{companyName}</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-200 hover:text-white cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNavLinks(true)}
            <div className="p-4 border-t border-white/15">
              <div className="text-sm font-semibold text-white">{user.fullName}</div>
              <div className="text-xs text-slate-300">{user.roleName}</div>
              <button
                type="button"
                onClick={onLogout}
                className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-white/10 rounded-md cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 truncate">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {topAction}
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
              <span className="font-medium text-slate-800">{user.username}</span>
              <span aria-hidden="true">·</span>
              <span>{user.roleName}</span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
