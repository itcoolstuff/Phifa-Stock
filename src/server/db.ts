import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import { ALL_PERMISSIONS, PermissionKey, RoleKey } from '../shared/types.ts';

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const configuredPath = process.env.PHIFA_DB_PATH?.trim();

export const DB_PATH = configuredPath
  ? path.resolve(configuredPath)
  : path.join(DEFAULT_DB_DIR, 'phifa_stock.db');

export const BACKUP_DIR = path.join(path.dirname(DB_PATH), 'backups');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

let dbInstance: DatabaseSync | null = null;

/**
 * Centralized SQLite database connection.
 * Structured with explicit transaction and parameterized query helpers
 * so a future migration to PostgreSQL only requires replacing this adapter.
 */
export function getDb(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = new DatabaseSync(DB_PATH);
    dbInstance.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function reloadDb(): DatabaseSync {
  closeDb();
  return getDb();
}

/**
 * Executes a callback inside an IMMEDIATE SQLite transaction.
 * Serializes concurrent writes across LAN workstations to guarantee
 * atomic stock and reception calculations.
 */
export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction was already closed
    }
    throw err;
  }
}

export async function createOnlineBackup(destinationPath: string): Promise<void> {
  const db = getDb();
  await sqliteBackup(db, destinationPath);
}

export function initDatabaseSchema(): void {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      role_key TEXT PRIMARY KEY,
      role_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_system_locked INTEGER NOT NULL DEFAULT 0,
      permissions_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role_key TEXT NOT NULL REFERENCES roles(role_key),
      is_active INTEGER NOT NULL DEFAULT 1,
      is_protected INTEGER NOT NULL DEFAULT 0,
      custom_permissions_json TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      last_login_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT NOT NULL,
      current_stock REAL NOT NULL DEFAULT 0,
      min_threshold REAL NOT NULL DEFAULT 0,
      critical_threshold REAL NOT NULL DEFAULT 0,
      storage_location TEXT NOT NULL DEFAULT '',
      unit_price REAL NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_reference TEXT NOT NULL UNIQUE COLLATE NOCASE,
      supplier_name TEXT NOT NULL DEFAULT '',
      supplier_contact TEXT NOT NULL DEFAULT '',
      order_date TEXT NOT NULL,
      expected_delivery_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      remarks TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty_ordered REAL NOT NULL,
      qty_received REAL NOT NULL DEFAULT 0,
      UNIQUE(po_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS issue_slips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slip_number TEXT NOT NULL UNIQUE COLLATE NOCASE,
      issue_date TEXT NOT NULL,
      branch_name TEXT NOT NULL DEFAULT '',
      document_type TEXT NOT NULL DEFAULT 'Stock Issue / Sales Slip',
      transaction_status TEXT NOT NULL DEFAULT 'ISSUED',
      client_number TEXT NOT NULL DEFAULT '',
      client_name TEXT NOT NULL DEFAULT '',
      client_address TEXT NOT NULL DEFAULT '',
      client_phone TEXT NOT NULL DEFAULT '',
      seller_name TEXT NOT NULL DEFAULT '',
      depot_type TEXT NOT NULL DEFAULT '',
      remarks TEXT NOT NULL DEFAULT '',
      total_articles INTEGER NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      balance_due REAL NOT NULL DEFAULT 0,
      currency_code TEXT NOT NULL DEFAULT 'USD',
      show_financials INTEGER NOT NULL DEFAULT 1,
      recorded_by_user_id INTEGER NOT NULL REFERENCES users(id),
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS issue_slip_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_slip_id INTEGER NOT NULL REFERENCES issue_slips(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_code TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL DEFAULT 0,
      total_price REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS receptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reception_sheet_number TEXT NOT NULL COLLATE NOCASE,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id),
      po_line_id INTEGER NOT NULL REFERENCES purchase_order_lines(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      reception_date TEXT NOT NULL,
      qty_received REAL NOT NULL,
      qty_expected_from_order REAL NOT NULL,
      qty_received_to_date REAL NOT NULL,
      qty_remaining REAL NOT NULL,
      received_by TEXT NOT NULL,
      recorded_by_user_id INTEGER NOT NULL REFERENCES users(id),
      remarks TEXT NOT NULL DEFAULT '',
      over_receive_authorized INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT DEFAULT NULL UNIQUE,
      is_sample INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(reception_sheet_number, po_line_id)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference TEXT NOT NULL UNIQUE COLLATE NOCASE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      movement_type TEXT NOT NULL CHECK(movement_type IN ('ENTRY','EXIT','ADJUSTMENT')),
      quantity_delta REAL NOT NULL,
      previous_stock REAL NOT NULL,
      resulting_stock REAL NOT NULL,
      created_at TEXT NOT NULL,
      recorded_by_user_id INTEGER NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL DEFAULT '',
      related_po_id INTEGER REFERENCES purchase_orders(id),
      related_reception_id INTEGER REFERENCES receptions(id),
      issue_slip_id INTEGER REFERENCES issue_slips(id),
      reversed_movement_id INTEGER REFERENCES stock_movements(id),
      idempotency_key TEXT DEFAULT NULL UNIQUE,
      is_sample INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_key TEXT NOT NULL UNIQUE,
      alert_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      entity_reference TEXT NOT NULL,
      is_resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      resolved_at TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      username TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backup_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      trigger_type TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_code ON products(product_code);
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
    CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_movements_type ON stock_movements(movement_type, created_at);
    CREATE INDEX IF NOT EXISTS idx_receptions_po ON receptions(po_id);
    CREATE INDEX IF NOT EXISTS idx_receptions_sheet ON receptions(reception_sheet_number);
    CREATE INDEX IF NOT EXISTS idx_notifications_active ON notifications(is_resolved, severity);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);

  seedDefaultRolesAndSettings(db);
}

function seedDefaultRolesAndSettings(db: DatabaseSync): void {
  const defaultRoles: Array<{
    roleKey: RoleKey;
    roleName: string;
    description: string;
    isSystemLocked: number;
    permissions: PermissionKey[];
  }> = [
    {
      roleKey: 'SUPER_USER_IT',
      roleName: 'Super User IT',
      description: 'Full administrative control over users, permissions, backups, settings, audit logs, and all stock operations.',
      isSystemLocked: 1,
      permissions: [...ALL_PERMISSIONS],
    },
    {
      roleKey: 'STOCK_MANAGER',
      roleName: 'Stock Manager',
      description: 'Manage products, purchase orders, receptions, stock entries/exits, authorized adjustments, and reports.',
      isSystemLocked: 0,
      permissions: [
        'dashboard.view',
        'products.view',
        'products.manage',
        'products.deactivate',
        'movements.view',
        'movements.entry',
        'movements.exit',
        'movements.adjust',
        'movements.reverse',
        'po.view',
        'po.manage',
        'po.cancel',
        'receptions.view',
        'receptions.create',
        'receptions.over_receive',
        'reports.view',
        'reports.export',
        'notifications.view',
      ],
    },
    {
      roleKey: 'STOCK_ASSISTANT',
      roleName: 'Stock Assistant',
      description: 'View stock, register authorized receptions, and record operational stock entries and exits.',
      isSystemLocked: 0,
      permissions: [
        'dashboard.view',
        'products.view',
        'movements.view',
        'movements.entry',
        'movements.exit',
        'po.view',
        'receptions.view',
        'receptions.create',
        'notifications.view',
      ],
    },
    {
      roleKey: 'VIEWER_AUDITOR',
      roleName: 'Viewer / Auditor',
      description: 'Read-only access to inventory, stock history, purchase orders, receptions, and reports.',
      isSystemLocked: 0,
      permissions: [
        'dashboard.view',
        'products.view',
        'movements.view',
        'po.view',
        'receptions.view',
        'reports.view',
        'reports.export',
        'notifications.view',
      ],
    },
  ];

  const insertRole = db.prepare(`
    INSERT OR IGNORE INTO roles (role_key, role_name, description, is_system_locked, permissions_json)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const role of defaultRoles) {
    insertRole.run(
      role.roleKey,
      role.roleName,
      role.description,
      role.isSystemLocked,
      JSON.stringify(role.permissions)
    );
  }

  const now = new Date().toISOString();
  const defaultSettings = {
    companyName: 'PHIFA',
    companyAddress: 'Configure company address in Settings',
    companyPhone: 'Configure phone in Settings',
    companyEmail: 'Configure email in Settings',
    branchName: 'Main Depot',
    currencyCode: 'USD',
    enableFinancialFields: true,
    enableSuppliers: true,
    allowOverReceiveWithAuth: true,
    returnPolicyText:
      'Returns subject to company inspection and policy. Damaged or used items are non-returnable.',
    backupRetentionCount: 14,
    autoBackupEnabled: false,
    autoBackupIntervalHours: 24,
  };

  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO app_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
  `);

  for (const [key, value] of Object.entries(defaultSettings)) {
    insertSetting.run(key, JSON.stringify(value), now);
  }
}
