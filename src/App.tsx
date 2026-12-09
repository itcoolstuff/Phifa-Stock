import { useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './api/client.ts';
import { Layout, NavPage } from './components/Layout.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { MovementsPage } from './pages/MovementsPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { PurchaseOrdersPage } from './pages/PurchaseOrdersPage.tsx';
import { ReceptionsPage } from './pages/ReceptionsPage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { UsersPage } from './pages/UsersPage.tsx';
import { AppSettings, AuthUser } from './shared/types.ts';

const PAGE_TITLES: Record<NavPage, string> = {
  dashboard: 'Dashboard',
  products: 'Products & Inventory',
  movements: 'Stock Movements & Issue Slips',
  'purchase-orders': 'Purchase Orders',
  receptions: 'Goods Receptions',
  reports: 'Reports & Analytics',
  notifications: 'Stock & Order Notifications',
  users: 'Users & Permissions',
  settings: 'Application Settings & Backups',
};

export default function App() {
  const [checkingBootstrap, setCheckingBootstrap] = useState(true);
  const [requiresBootstrap, setRequiresBootstrap] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<AppSettings>({
    companyName: 'PHIFA',
    companyAddress: '',
    companyPhone: '',
    companyEmail: '',
    branchName: 'Main Depot',
    currencyCode: 'USD',
    enableFinancialFields: true,
    enableSuppliers: true,
    allowOverReceiveWithAuth: true,
    returnPolicyText: '',
    backupRetentionCount: 14,
    autoBackupEnabled: false,
    autoBackupIntervalHours: 24,
  });

  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [pageFilter, setPageFilter] = useState<Record<string, string> | undefined>(undefined);
  const [preselectedPoId, setPreselectedPoId] = useState<number | null>(null);
  const [notificationCount, setNotificationCount] = useState<number>(0);

  useEffect(() => {
    apiRequest<{ requiresBootstrap: boolean }>('/auth/bootstrap-status')
      .then((res) => setRequiresBootstrap(res.requiresBootstrap))
      .catch(() => {})
      .finally(() => setCheckingBootstrap(false));
  }, []);

  const refreshNotificationCount = async () => {
    if (!user) return;
    try {
      const res = await apiRequest<{ active: Array<unknown> }>('/notifications');
      setNotificationCount(res.active.length);
    } catch {
      // ignore if user lacks notifications.view
    }
  };

  useEffect(() => {
    if (user) {
      refreshNotificationCount();
    }
  }, [user]);

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setActivePage('dashboard');
  };

  const navigateFiltered = (page: NavPage, filter?: Record<string, string>) => {
    setPageFilter(filter);
    setActivePage(page);
  };

  if (checkingBootstrap) {
    return (
      <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center text-sm text-slate-600">
        Loading PHIFA Stock Management...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        requiresBootstrap={requiresBootstrap}
        onAuthenticated={(authUser, appSettings) => {
          setUser(authUser);
          setSettings(appSettings);
          setRequiresBootstrap(false);
          setActivePage('dashboard');
        }}
      />
    );
  }

  return (
    <Layout
      user={user}
      companyName={settings.companyName || 'PHIFA'}
      activePage={activePage}
      pageTitle={PAGE_TITLES[activePage]}
      notificationCount={notificationCount}
      onNavigate={(page) => {
        setPageFilter(undefined);
        setActivePage(page);
      }}
      onLogout={handleLogout}
    >
      {activePage === 'dashboard' && (
        <DashboardPage
          user={user}
          onNavigateFiltered={navigateFiltered}
          onRefreshNotifications={refreshNotificationCount}
        />
      )}

      {activePage === 'products' && (
        <ProductsPage
          user={user}
          currencyCode={settings.currencyCode}
          initialFilter={pageFilter}
          onRefreshNotifications={refreshNotificationCount}
        />
      )}

      {activePage === 'movements' && (
        <MovementsPage
          user={user}
          settings={settings}
          onRefreshNotifications={refreshNotificationCount}
        />
      )}

      {activePage === 'purchase-orders' && (
        <PurchaseOrdersPage
          user={user}
          settings={settings}
          initialFilter={pageFilter}
          onNavigateToReception={(poId) => {
            setPreselectedPoId(poId);
            setActivePage('receptions');
          }}
          onRefreshNotifications={refreshNotificationCount}
        />
      )}

      {activePage === 'receptions' && (
        <ReceptionsPage
          user={user}
          settings={settings}
          preselectedPoId={preselectedPoId}
          onClearPreselectedPo={() => setPreselectedPoId(null)}
          onRefreshNotifications={refreshNotificationCount}
        />
      )}

      {activePage === 'reports' && <ReportsPage user={user} />}

      {activePage === 'notifications' && (
        <NotificationsPage
          onNavigateFiltered={navigateFiltered}
          onSyncCount={setNotificationCount}
        />
      )}

      {activePage === 'users' && <UsersPage currentUser={user} />}

      {activePage === 'settings' && (
        <SettingsPage
          user={user}
          settings={settings}
          onSettingsUpdated={setSettings}
          onRefreshNotifications={refreshNotificationCount}
        />
      )}
    </Layout>
  );
}
