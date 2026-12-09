import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import {
  ALL_PERMISSIONS,
  AppSettings,
  IssueSlip,
  MovementType,
  PermissionKey,
  Product,
  PurchaseOrder,
  PurchaseOrderStatus,
  ReceptionRecord,
  RoleKey,
  StockHealthStatus,
} from '../shared/types.ts';
import { logAudit } from './audit.ts';
import {
  AuthenticatedRequest,
  bootstrapSuperUser,
  createSessionForUser,
  getAuthUserById,
  getClientIp,
  hasPermission,
  hashPassword,
  requireAuth,
  requirePermission,
  requiresInitialSetup,
  revokeSession,
  verifyPassword,
} from './auth.ts';
import {
  BACKUP_DIR,
  createOnlineBackup,
  DB_PATH,
  getDb,
  reloadDb,
  runInTransaction,
} from './db.ts';
import {
  generateIssueSlipExcel,
  generateIssueSlipPdf,
  generateReceptionExcel,
  generateReceptionPdf,
  generateReportExcel,
  generateReportPdf,
  ReportExportPayload,
} from './exports.ts';
import { syncNotifications } from './notifications.ts';
import { clearSampleTestData, loadSampleTestData } from './sampleData.ts';

function computeStockStatus(
  stock: number,
  minThreshold: number,
  criticalThreshold: number
): StockHealthStatus {
  if (stock <= 0) return 'OUT_OF_STOCK';
  if (criticalThreshold > 0 && stock <= criticalThreshold) return 'CRITICAL';
  if (minThreshold > 0 && stock <= minThreshold) return 'LOW';
  return 'NORMAL';
}

export function getSettings(): AppSettings {
  const db = getDb();
  const rows = db
    .prepare(`SELECT key, value_json FROM app_settings`)
    .all() as Array<{ key: string; value_json: string }>;
  const map: Record<string, unknown> = {};
  for (const r of rows) {
    map[r.key] = JSON.parse(r.value_json);
  }
  return {
    companyName: String(map.companyName ?? 'PHIFA'),
    companyAddress: String(map.companyAddress ?? ''),
    companyPhone: String(map.companyPhone ?? ''),
    companyEmail: String(map.companyEmail ?? ''),
    branchName: String(map.branchName ?? 'Main Depot'),
    currencyCode: String(map.currencyCode ?? 'USD'),
    enableFinancialFields: Boolean(map.enableFinancialFields ?? true),
    enableSuppliers: Boolean(map.enableSuppliers ?? true),
    allowOverReceiveWithAuth: Boolean(map.allowOverReceiveWithAuth ?? true),
    returnPolicyText: String(map.returnPolicyText ?? ''),
    backupRetentionCount: Number(map.backupRetentionCount ?? 14),
    autoBackupEnabled: Boolean(map.autoBackupEnabled ?? false),
    autoBackupIntervalHours: Number(map.autoBackupIntervalHours ?? 24),
  };
}

function nextSequentialRef(prefix: string, table: string, column: string): string {
  const db = getDb();
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM ${table}`)
    .get() as { cnt: number };
  const seq = String(row.cnt + 1).padStart(4, '0');
  const candidate = `${prefix}-${datePart}-${seq}`;
  const exists = db
    .prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`)
    .get(candidate);
  if (!exists) return candidate;
  return `${prefix}-${datePart}-${Date.now().toString().slice(-5)}`;
}

function mapProductRow(r: Record<string, unknown>): Product {
  const currentStock = Number(r.current_stock);
  const minThreshold = Number(r.min_threshold);
  const criticalThreshold = Number(r.critical_threshold);
  return {
    id: Number(r.id),
    productCode: String(r.product_code),
    name: String(r.name),
    category: String(r.category),
    unit: String(r.unit),
    currentStock,
    minThreshold,
    criticalThreshold,
    storageLocation: String(r.storage_location ?? ''),
    unitPrice: Number(r.unit_price ?? 0),
    description: String(r.description ?? ''),
    isActive: Number(r.is_active) === 1,
    isSample: Number(r.is_sample) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    stockStatus: computeStockStatus(currentStock, minThreshold, criticalThreshold),
    hasTransactions: r.tx_count !== undefined ? Number(r.tx_count) > 0 : undefined,
  };
}

export function createApiRouter(): Router {
  const router = express.Router();

  // ================= AUTH =================
  router.get('/auth/bootstrap-status', (_req, res) => {
    res.json({ requiresBootstrap: requiresInitialSetup() });
  });

  router.post('/auth/bootstrap', (req, res) => {
    try {
      const { username, fullName, email, password } = req.body ?? {};
      const result = bootstrapSuperUser(
        String(username ?? 'super_it'),
        String(fullName ?? 'SUPER USER IT'),
        String(email ?? ''),
        String(password ?? ''),
        getClientIp(req),
        String(req.headers['user-agent'] ?? '')
      );
      res.status(201).json({
        user: result.user,
        token: result.token,
        settings: getSettings(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to initialize Super User IT.',
      });
    }
  });

  router.post('/auth/login', (req, res) => {
    const { username, password } = req.body ?? {};
    const cleanUser = String(username ?? '').trim();
    const rawPass = String(password ?? '');

    if (!cleanUser || !rawPass) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, username, password_hash, password_salt, is_active FROM users WHERE username = ?`
      )
      .get(cleanUser) as
      | {
          id: number;
          username: string;
          password_hash: string;
          password_salt: string;
          is_active: number;
        }
      | undefined;

    const ip = getClientIp(req);
    if (!row || !verifyPassword(rawPass, row.password_hash, row.password_salt)) {
      logAudit({
        username: cleanUser,
        action: 'LOGIN_FAILED',
        entityType: 'AUTH',
        details: 'Invalid credentials',
        ipAddress: ip,
      });
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (row.is_active !== 1) {
      logAudit({
        userId: row.id,
        username: row.username,
        action: 'LOGIN_BLOCKED',
        entityType: 'AUTH',
        details: 'Deactivated account attempted sign-in',
        ipAddress: ip,
      });
      res.status(403).json({ error: 'This account is deactivated. Contact Super User IT.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).run(now, row.id);

    const token = createSessionForUser(
      row.id,
      ip,
      String(req.headers['user-agent'] ?? ''),
      db
    );
    const user = getAuthUserById(row.id, db);

    logAudit({
      userId: row.id,
      username: row.username,
      action: 'LOGIN_SUCCESS',
      entityType: 'AUTH',
      entityId: row.id,
      details: 'User signed in',
      ipAddress: ip,
    });

    res.json({ user, token, settings: getSettings() });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.sessionTokenHash) {
      revokeSession(req.sessionTokenHash);
    }
    if (req.authUser) {
      logAudit({
        userId: req.authUser.id,
        username: req.authUser.username,
        action: 'LOGOUT',
        entityType: 'AUTH',
        entityId: req.authUser.id,
        ipAddress: getClientIp(req),
      });
    }
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser, settings: getSettings() });
  });

  // ================= USERS & ROLES =================
  router.get(
    '/users',
    requireAuth,
    requirePermission('users.manage'),
    (_req, res) => {
      const db = getDb();
      const rows = db
        .prepare(`SELECT id FROM users ORDER BY is_protected DESC, username ASC`)
        .all() as Array<{ id: number }>;
      const users = rows
        .map((r) => getAuthUserById(r.id, db))
        .filter((u): u is NonNullable<typeof u> => Boolean(u));
      res.json({ users });
    }
  );

  router.post(
    '/users',
    requireAuth,
    requirePermission('users.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const { username, fullName, email, password, roleKey } = req.body ?? {};
        const cleanUsername = String(username ?? '').trim();
        const cleanFullName = String(fullName ?? '').trim();
        const cleanEmail = String(email ?? '').trim();
        const rawPassword = String(password ?? '');
        const cleanRole = String(roleKey ?? 'STOCK_ASSISTANT') as RoleKey;

        if (cleanUsername.length < 3) {
          res.status(400).json({ error: 'Username must be at least 3 characters.' });
          return;
        }
        if (!cleanFullName) {
          res.status(400).json({ error: 'Full name is required.' });
          return;
        }
        if (rawPassword.length < 8) {
          res.status(400).json({ error: 'Password must be at least 8 characters.' });
          return;
        }
        if (cleanRole === 'SUPER_USER_IT' && actor.roleKey !== 'SUPER_USER_IT') {
          res.status(403).json({ error: 'Only Super User IT can assign the Super User IT role.' });
          return;
        }

        const db = getDb();
        const roleRow = db
          .prepare(`SELECT role_key FROM roles WHERE role_key = ?`)
          .get(cleanRole);
        if (!roleRow) {
          res.status(400).json({ error: 'Invalid role selected.' });
          return;
        }

        const existing = db
          .prepare(`SELECT id FROM users WHERE username = ?`)
          .get(cleanUsername);
        if (existing) {
          res.status(409).json({ error: 'Username already exists.' });
          return;
        }

        const countRow = db
          .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1`)
          .get() as { cnt: number };
        if (countRow.cnt >= 10) {
          res.status(400).json({
            error: 'Active user cap reached. Deactivate unused accounts before creating new ones.',
          });
          return;
        }

        const { hash, salt } = hashPassword(rawPassword);
        const now = new Date().toISOString();
        const insert = db
          .prepare(
            `INSERT INTO users (username, full_name, email, password_hash, password_salt, role_key, is_active, is_protected, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)`
          )
          .run(cleanUsername, cleanFullName, cleanEmail, hash, salt, cleanRole, now);

        const createdId = Number(insert.lastInsertRowid);
        const createdUser = getAuthUserById(createdId, db);

        logAudit({
          userId: actor.id,
          username: actor.username,
          action: 'USER_CREATED',
          entityType: 'USER',
          entityId: createdId,
          details: `Created user ${cleanUsername} with role ${cleanRole}`,
          ipAddress: getClientIp(req),
        });

        res.status(201).json({ user: createdUser });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to create user.',
        });
      }
    }
  );

  router.patch(
    '/users/:id',
    requireAuth,
    requirePermission('users.manage'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      const targetId = Number(req.params.id);
      const db = getDb();
      const target = db
        .prepare(`SELECT id, username, role_key, is_protected, is_active FROM users WHERE id = ?`)
        .get(targetId) as
        | {
            id: number;
            username: string;
            role_key: RoleKey;
            is_protected: number;
            is_active: number;
          }
        | undefined;

      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const { fullName, email, roleKey, isActive, customPermissions } = req.body ?? {};

      // Prevent ordinary users from changing their own role/permissions
      if (target.id === actor.id && (roleKey !== undefined || customPermissions !== undefined)) {
        res.status(403).json({ error: 'Users cannot modify their own role or permissions.' });
        return;
      }

      // Protect primary SUPER USER IT account
      if (target.is_protected === 1) {
        if (isActive === false) {
          res.status(403).json({
            error: 'The protected Super User IT account cannot be deactivated.',
          });
          return;
        }
        if (roleKey && roleKey !== 'SUPER_USER_IT') {
          res.status(403).json({
            error: 'The protected Super User IT account cannot be downgraded.',
          });
          return;
        }
      }

      if (roleKey === 'SUPER_USER_IT' && actor.roleKey !== 'SUPER_USER_IT') {
        res.status(403).json({ error: 'Only Super User IT can assign Super User IT role.' });
        return;
      }

      const nextFullName = fullName !== undefined ? String(fullName).trim() : undefined;
      const nextEmail = email !== undefined ? String(email).trim() : undefined;
      const nextRole = roleKey !== undefined ? (String(roleKey) as RoleKey) : target.role_key;
      const nextActive =
        isActive !== undefined ? (Boolean(isActive) ? 1 : 0) : target.is_active;

      let customPermJson: string | null | undefined = undefined;
      if (customPermissions !== undefined) {
        if (actor.roleKey !== 'SUPER_USER_IT') {
          res.status(403).json({ error: 'Only Super User IT can override user permissions.' });
          return;
        }
        if (customPermissions === null) {
          customPermJson = null;
        } else if (Array.isArray(customPermissions)) {
          const valid = customPermissions.filter((p): p is PermissionKey =>
            (ALL_PERMISSIONS as readonly string[]).includes(p)
          );
          customPermJson = JSON.stringify(valid);
        }
      }

      db.prepare(
        `UPDATE users SET
          full_name = COALESCE(?, full_name),
          email = COALESCE(?, email),
          role_key = ?,
          is_active = ?,
          custom_permissions_json = CASE WHEN ? = 1 THEN ? ELSE custom_permissions_json END
         WHERE id = ?`
      ).run(
        nextFullName || null,
        nextEmail ?? null,
        nextRole,
        nextActive,
        customPermJson !== undefined ? 1 : 0,
        customPermJson ?? null,
        targetId
      );

      if (nextActive === 0) {
        db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetId);
      }

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: 'USER_UPDATED',
        entityType: 'USER',
        entityId: targetId,
        details: `Updated user ${target.username} (role: ${nextRole}, active: ${nextActive === 1})`,
        ipAddress: getClientIp(req),
      });

      res.json({ user: getAuthUserById(targetId, db) });
    }
  );

  router.post(
    '/users/:id/reset-password',
    requireAuth,
    requirePermission('users.manage'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      const targetId = Number(req.params.id);
      const newPassword = String(req.body?.newPassword ?? '');
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const db = getDb();
      const target = db
        .prepare(`SELECT id, username, is_protected FROM users WHERE id = ?`)
        .get(targetId) as
        | { id: number; username: string; is_protected: number }
        | undefined;

      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (target.is_protected === 1 && actor.id !== target.id) {
        res.status(403).json({
          error: 'Only the protected Super User IT account can change its own password.',
        });
        return;
      }

      const { hash, salt } = hashPassword(newPassword);
      db.prepare(`UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?`).run(
        hash,
        salt,
        targetId
      );

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: 'USER_PASSWORD_RESET',
        entityType: 'USER',
        entityId: targetId,
        details: `Password updated for ${target.username}`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    }
  );

  router.get(
    '/roles',
    requireAuth,
    requirePermission('users.manage'),
    (_req, res) => {
      const db = getDb();
      const rows = db
        .prepare(`SELECT role_key, role_name, description, is_system_locked, permissions_json FROM roles`)
        .all() as Array<{
        role_key: RoleKey;
        role_name: string;
        description: string;
        is_system_locked: number;
        permissions_json: string;
      }>;

      res.json({
        roles: rows.map((r) => ({
          roleKey: r.role_key,
          roleName: r.role_name,
          description: r.description,
          isSystemLocked: r.is_system_locked === 1,
          permissions: JSON.parse(r.permissions_json) as PermissionKey[],
        })),
      });
    }
  );

  router.put(
    '/roles/:roleKey',
    requireAuth,
    requirePermission('roles.manage'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      if (actor.roleKey !== 'SUPER_USER_IT') {
        res.status(403).json({ error: 'Only Super User IT can modify role permissions.' });
        return;
      }
      const roleKey = req.params.roleKey as RoleKey;
      const db = getDb();
      const existing = db
        .prepare(`SELECT role_key, is_system_locked FROM roles WHERE role_key = ?`)
        .get(roleKey) as { role_key: string; is_system_locked: number } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Role not found.' });
        return;
      }
      if (existing.is_system_locked === 1) {
        res.status(403).json({ error: 'Super User IT permissions are locked and cannot be reduced.' });
        return;
      }

      const incoming = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
      const valid = incoming.filter((p: string): p is PermissionKey =>
        (ALL_PERMISSIONS as readonly string[]).includes(p)
      );

      db.prepare(`UPDATE roles SET permissions_json = ? WHERE role_key = ?`).run(
        JSON.stringify(valid),
        roleKey
      );

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: 'ROLE_PERMISSIONS_UPDATED',
        entityType: 'ROLE',
        entityId: roleKey,
        details: `Updated permissions (${valid.length} granted)`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true, permissions: valid });
    }
  );

  // ================= SETTINGS & SAMPLE DATA =================
  router.get('/settings', requireAuth, (_req, res) => {
    res.json({ settings: getSettings() });
  });

  router.put(
    '/settings',
    requireAuth,
    requirePermission('settings.manage'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      const body = req.body ?? {};
      const allowedKeys: Array<keyof AppSettings> = [
        'companyName',
        'companyAddress',
        'companyPhone',
        'companyEmail',
        'branchName',
        'currencyCode',
        'enableFinancialFields',
        'enableSuppliers',
        'allowOverReceiveWithAuth',
        'returnPolicyText',
        'backupRetentionCount',
        'autoBackupEnabled',
        'autoBackupIntervalHours',
      ];
      const db = getDb();
      const now = new Date().toISOString();
      const stmt = db.prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      );

      for (const k of allowedKeys) {
        if (body[k] !== undefined) {
          stmt.run(k, JSON.stringify(body[k]), now);
        }
      }

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: 'SETTINGS_UPDATED',
        entityType: 'SETTINGS',
        details: 'Updated application configuration',
        ipAddress: getClientIp(req),
      });

      res.json({ settings: getSettings() });
    }
  );

  router.post(
    '/sample-data/load',
    requireAuth,
    requirePermission('settings.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        const result = loadSampleTestData(req.authUser!, getClientIp(req));
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to load sample data.',
        });
      }
    }
  );

  router.post(
    '/sample-data/clear',
    requireAuth,
    requirePermission('settings.manage'),
    (req: AuthenticatedRequest, res) => {
      clearSampleTestData(req.authUser!, getClientIp(req));
      res.json({ ok: true });
    }
  );

  // ================= DASHBOARD =================
  router.get(
    '/dashboard',
    requireAuth,
    requirePermission('dashboard.view'),
    (req, res) => {
      const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30)));
      const db = getDb();
      syncNotifications(db);

      const today = new Date().toISOString().slice(0, 10);
      const cutoffIso = new Date(Date.now() - days * 86400_000).toISOString();

      const productSummary = db
        .prepare(
          `SELECT
            COUNT(*) AS active_products,
            COALESCE(SUM(current_stock), 0) AS total_stock,
            COALESCE(SUM(CASE WHEN current_stock > 0 AND critical_threshold > 0 AND current_stock <= critical_threshold THEN 1 ELSE 0 END), 0) AS critical_stock_count,
            COALESCE(SUM(CASE WHEN current_stock > critical_threshold AND min_threshold > 0 AND current_stock <= min_threshold THEN 1 ELSE 0 END), 0) AS low_stock_count,
            COALESCE(SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count
           FROM products
           WHERE is_active = 1`
        )
        .get() as Record<string, number>;

      const poSummary = db
        .prepare(
          `SELECT
            COALESCE(SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END), 0) AS pending_pos,
            COALESCE(SUM(CASE WHEN status = 'Partially Received' THEN 1 ELSE 0 END), 0) AS partial_pos,
            COALESCE(SUM(CASE WHEN status IN ('Pending', 'Partially Received') AND expected_delivery_date < ? THEN 1 ELSE 0 END), 0) AS overdue_pos
           FROM purchase_orders`
        )
        .get(today) as Record<string, number>;

      const recentMovements = db
        .prepare(
          `SELECT m.id, m.reference, m.movement_type, m.quantity_delta, m.previous_stock, m.resulting_stock,
                  m.created_at, m.reason, m.is_sample,
                  p.product_code, p.name AS product_name, p.unit,
                  u.full_name AS recorded_by_name
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           JOIN users u ON u.id = m.recorded_by_user_id
           ORDER BY m.created_at DESC, m.id DESC
           LIMIT 8`
        )
        .all();

      const recentReceptions = db
        .prepare(
          `SELECT r.id, r.reception_sheet_number, r.reception_date, r.qty_received, r.qty_remaining,
                  r.received_by, r.is_sample, r.created_at,
                  po.po_reference, p.product_code, p.name AS product_name, p.unit,
                  u.full_name AS recorded_by_name
           FROM receptions r
           JOIN purchase_orders po ON po.id = r.po_id
           JOIN products p ON p.id = r.product_id
           JOIN users u ON u.id = r.recorded_by_user_id
           ORDER BY r.created_at DESC, r.id DESC
           LIMIT 8`
        )
        .all();

      const mostRequested = db
        .prepare(
          `SELECT p.id AS product_id, p.product_code, p.name AS product_name, p.unit,
                  SUM(ABS(m.quantity_delta)) AS total_issued,
                  COUNT(*) AS exit_transactions
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           WHERE m.movement_type = 'EXIT'
             AND m.created_at >= ?
             AND m.id NOT IN (
               SELECT reversed_movement_id FROM stock_movements WHERE reversed_movement_id IS NOT NULL
             )
           GROUP BY p.id
           ORDER BY total_issued DESC
           LIMIT 10`
        )
        .all(cutoffIso);

      const activeNotifications = db
        .prepare(
          `SELECT id, alert_key, alert_type, severity, title, message, entity_type, entity_id, entity_reference, is_resolved, created_at
           FROM notifications
           WHERE is_resolved = 0
           ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END, created_at DESC`
        )
        .all();

      const sampleCountRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM products WHERE is_sample = 1`)
        .get() as { cnt: number };

      res.json({
        kpis: {
          activeProducts: productSummary.active_products ?? 0,
          totalAvailableStock: Number(productSummary.total_stock ?? 0),
          lowStockCount: productSummary.low_stock_count ?? 0,
          criticalStockCount: productSummary.critical_stock_count ?? 0,
          outOfStockCount: productSummary.out_of_stock_count ?? 0,
          pendingPos: poSummary.pending_pos ?? 0,
          partialPos: poSummary.partial_pos ?? 0,
          overduePos: poSummary.overdue_pos ?? 0,
        },
        recentMovements,
        recentReceptions,
        mostRequested,
        activeNotifications,
        hasSampleData: sampleCountRow.cnt > 0,
        days,
      });
    }
  );

  // ================= PRODUCTS =================
  router.get(
    '/products',
    requireAuth,
    requirePermission('products.view'),
    (req, res) => {
      const search = String(req.query.search ?? '').trim();
      const category = String(req.query.category ?? '').trim();
      const status = String(req.query.status ?? 'active'); // active | inactive | all
      const health = String(req.query.health ?? 'all'); // all | LOW | CRITICAL | OUT_OF_STOCK | NORMAL

      const db = getDb();
      const where: string[] = [];
      const params: Array<string | number> = [];

      if (search) {
        where.push(`(p.product_code LIKE ? OR p.name LIKE ? OR p.storage_location LIKE ?)`);
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (category && category !== 'all') {
        where.push(`p.category = ?`);
        params.push(category);
      }
      if (status === 'active') {
        where.push(`p.is_active = 1`);
      } else if (status === 'inactive') {
        where.push(`p.is_active = 0`);
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT p.*,
                  (SELECT COUNT(*) FROM stock_movements sm WHERE sm.product_id = p.id) +
                  (SELECT COUNT(*) FROM purchase_order_lines pol WHERE pol.product_id = p.id) AS tx_count
           FROM products p
           ${whereSql}
           ORDER BY p.product_code ASC`
        )
        .all(...params) as Array<Record<string, unknown>>;

      let mapped = rows.map(mapProductRow);
      if (health !== 'all') {
        mapped = mapped.filter((p) => p.stockStatus === health);
      }

      const categories = db
        .prepare(`SELECT DISTINCT category FROM products ORDER BY category ASC`)
        .all() as Array<{ category: string }>;

      res.json({
        products: mapped,
        categories: categories.map((c) => c.category),
      });
    }
  );

  router.get(
    '/products/:id',
    requireAuth,
    requirePermission('products.view'),
    (req, res) => {
      const id = Number(req.params.id);
      const db = getDb();
      const row = db
        .prepare(
          `SELECT p.*,
                  (SELECT COUNT(*) FROM stock_movements sm WHERE sm.product_id = p.id) +
                  (SELECT COUNT(*) FROM purchase_order_lines pol WHERE pol.product_id = p.id) AS tx_count
           FROM products p WHERE p.id = ?`
        )
        .get(id) as Record<string, unknown> | undefined;

      if (!row) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const movements = db
        .prepare(
          `SELECT m.*, u.full_name AS recorded_by_name,
                  po.po_reference, r.reception_sheet_number, s.slip_number AS issue_slip_number
           FROM stock_movements m
           JOIN users u ON u.id = m.recorded_by_user_id
           LEFT JOIN purchase_orders po ON po.id = m.related_po_id
           LEFT JOIN receptions r ON r.id = m.related_reception_id
           LEFT JOIN issue_slips s ON s.id = m.issue_slip_id
           WHERE m.product_id = ?
           ORDER BY m.created_at DESC, m.id DESC`
        )
        .all(id);

      res.json({
        product: mapProductRow(row),
        movements,
      });
    }
  );

  router.post(
    '/products',
    requireAuth,
    requirePermission('products.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const {
          productCode,
          name,
          category,
          unit,
          initialStock,
          minThreshold,
          criticalThreshold,
          storageLocation,
          unitPrice,
          description,
        } = req.body ?? {};

        const code = String(productCode ?? '').trim().toUpperCase();
        const prodName = String(name ?? '').trim();
        const cat = String(category ?? '').trim();
        const unitVal = String(unit ?? '').trim();
        const initQty = Number(initialStock ?? 0);
        const minVal = Number(minThreshold ?? 0);
        const critVal = Number(criticalThreshold ?? 0);
        const priceVal = Number(unitPrice ?? 0);

        if (!code || !prodName || !cat || !unitVal) {
          res.status(400).json({
            error: 'Product code, product name, category, and unit of measurement are required.',
          });
          return;
        }
        if (initQty < 0 || minVal < 0 || critVal < 0 || priceVal < 0) {
          res.status(400).json({ error: 'Numeric values cannot be negative.' });
          return;
        }
        if (critVal > minVal && minVal > 0) {
          res.status(400).json({
            error: 'Critical threshold cannot exceed minimum stock threshold.',
          });
          return;
        }

        const created = runInTransaction((db) => {
          const dup = db
            .prepare(`SELECT id FROM products WHERE product_code = ?`)
            .get(code);
          if (dup) {
            throw new Error(`Product code "${code}" already exists.`);
          }

          const now = new Date().toISOString();
          const insert = db
            .prepare(
              `INSERT INTO products (
                product_code, name, category, unit, current_stock, min_threshold, critical_threshold,
                storage_location, unit_price, description, is_active, is_sample, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
            )
            .run(
              code,
              prodName,
              cat,
              unitVal,
              initQty,
              minVal,
              critVal,
              String(storageLocation ?? '').trim(),
              priceVal,
              String(description ?? '').trim(),
              now,
              now
            );

          const productId = Number(insert.lastInsertRowid);

          if (initQty > 0) {
            const ref = nextSequentialRef('MOV', 'stock_movements', 'reference');
            db.prepare(
              `INSERT INTO stock_movements (
                reference, product_id, movement_type, quantity_delta, previous_stock, resulting_stock,
                created_at, recorded_by_user_id, reason
              ) VALUES (?, ?, 'ENTRY', ?, 0, ?, ?, ?, 'Opening initial stock on product creation')`
            ).run(ref, productId, initQty, initQty, now, actor.id);
          }

          syncNotifications(db);

          logAudit(
            {
              userId: actor.id,
              username: actor.username,
              action: 'PRODUCT_CREATED',
              entityType: 'PRODUCT',
              entityId: productId,
              details: `Created product ${code} (${prodName}), initial stock: ${initQty} ${unitVal}`,
              ipAddress: getClientIp(req),
            },
            db
          );

          const row = db
            .prepare(`SELECT * FROM products WHERE id = ?`)
            .get(productId) as Record<string, unknown>;
          return mapProductRow(row);
        });

        res.status(201).json({ product: created });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to create product.',
        });
      }
    }
  );

  router.put(
    '/products/:id',
    requireAuth,
    requirePermission('products.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const id = Number(req.params.id);
        const {
          productCode,
          name,
          category,
          unit,
          minThreshold,
          criticalThreshold,
          storageLocation,
          unitPrice,
          description,
        } = req.body ?? {};

        const code = String(productCode ?? '').trim().toUpperCase();
        const prodName = String(name ?? '').trim();
        const cat = String(category ?? '').trim();
        const unitVal = String(unit ?? '').trim();
        const minVal = Number(minThreshold ?? 0);
        const critVal = Number(criticalThreshold ?? 0);
        const priceVal = Number(unitPrice ?? 0);

        if (!code || !prodName || !cat || !unitVal) {
          res.status(400).json({
            error: 'Product code, name, category, and unit are required.',
          });
          return;
        }
        if (minVal < 0 || critVal < 0 || priceVal < 0) {
          res.status(400).json({ error: 'Thresholds and prices cannot be negative.' });
          return;
        }
        if (critVal > minVal && minVal > 0) {
          res.status(400).json({
            error: 'Critical threshold cannot exceed minimum threshold.',
          });
          return;
        }

        const updated = runInTransaction((db) => {
          const existing = db
            .prepare(`SELECT id, product_code FROM products WHERE id = ?`)
            .get(id) as { id: number; product_code: string } | undefined;
          if (!existing) {
            throw new Error('Product not found.');
          }

          const dup = db
            .prepare(`SELECT id FROM products WHERE product_code = ? AND id != ?`)
            .get(code, id);
          if (dup) {
            throw new Error(`Another product already uses code "${code}".`);
          }

          const now = new Date().toISOString();
          db.prepare(
            `UPDATE products SET
              product_code = ?, name = ?, category = ?, unit = ?,
              min_threshold = ?, critical_threshold = ?, storage_location = ?,
              unit_price = ?, description = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            code,
            prodName,
            cat,
            unitVal,
            minVal,
            critVal,
            String(storageLocation ?? '').trim(),
            priceVal,
            String(description ?? '').trim(),
            now,
            id
          );

          syncNotifications(db);

          logAudit(
            {
              userId: actor.id,
              username: actor.username,
              action: 'PRODUCT_UPDATED',
              entityType: 'PRODUCT',
              entityId: id,
              details: `Updated product ${code} (${prodName})`,
              ipAddress: getClientIp(req),
            },
            db
          );

          const row = db
            .prepare(`SELECT * FROM products WHERE id = ?`)
            .get(id) as Record<string, unknown>;
          return mapProductRow(row);
        });

        res.json({ product: updated });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to update product.',
        });
      }
    }
  );

  router.patch(
    '/products/:id/status',
    requireAuth,
    requirePermission('products.deactivate'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      const id = Number(req.params.id);
      const isActive = Boolean(req.body?.isActive);

      const db = getDb();
      const existing = db
        .prepare(`SELECT id, product_code, name FROM products WHERE id = ?`)
        .get(id) as { id: number; product_code: string; name: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(`UPDATE products SET is_active = ?, updated_at = ? WHERE id = ?`).run(
        isActive ? 1 : 0,
        now,
        id
      );

      syncNotifications(db);

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: isActive ? 'PRODUCT_REACTIVATED' : 'PRODUCT_DEACTIVATED',
        entityType: 'PRODUCT',
        entityId: id,
        details: `${isActive ? 'Reactivated' : 'Deactivated'} product ${existing.product_code}`,
        ipAddress: getClientIp(req),
      });

      const updated = db
        .prepare(`SELECT * FROM products WHERE id = ?`)
        .get(id) as Record<string, unknown>;
      res.json({ product: mapProductRow(updated) });
    }
  );

  router.delete(
    '/products/:id',
    requireAuth,
    requirePermission('products.deactivate'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      const id = Number(req.params.id);
      const db = getDb();

      const existing = db
        .prepare(`SELECT id, product_code FROM products WHERE id = ?`)
        .get(id) as { id: number; product_code: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      const txCount = db
        .prepare(
          `SELECT
            (SELECT COUNT(*) FROM stock_movements WHERE product_id = ?) +
            (SELECT COUNT(*) FROM purchase_order_lines WHERE product_id = ?) +
            (SELECT COUNT(*) FROM receptions WHERE product_id = ?) AS cnt`
        )
        .get(id, id, id) as { cnt: number };

      if (txCount.cnt > 0) {
        res.status(409).json({
          error:
            'Products with historical transactions cannot be permanently deleted. Deactivate the product instead.',
        });
        return;
      }

      db.prepare(`DELETE FROM products WHERE id = ?`).run(id);
      syncNotifications(db);

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: 'PRODUCT_DELETED',
        entityType: 'PRODUCT',
        entityId: id,
        details: `Deleted unused product ${existing.product_code}`,
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    }
  );

  // ================= STOCK MOVEMENTS =================
  router.get(
    '/movements',
    requireAuth,
    requirePermission('movements.view'),
    (req, res) => {
      const search = String(req.query.search ?? '').trim();
      const movementType = String(req.query.movementType ?? 'all');
      const productId = Number(req.query.productId ?? 0);
      const dateFrom = String(req.query.dateFrom ?? '').trim();
      const dateTo = String(req.query.dateTo ?? '').trim();

      const db = getDb();
      const where: string[] = [];
      const params: Array<string | number> = [];

      if (search) {
        where.push(
          `(m.reference LIKE ? OR p.product_code LIKE ? OR p.name LIKE ? OR m.reason LIKE ?)`
        );
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (movementType && movementType !== 'all') {
        where.push(`m.movement_type = ?`);
        params.push(movementType);
      }
      if (productId > 0) {
        where.push(`m.product_id = ?`);
        params.push(productId);
      }
      if (dateFrom) {
        where.push(`substr(m.created_at, 1, 10) >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push(`substr(m.created_at, 1, 10) <= ?`);
        params.push(dateTo);
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT m.*, p.product_code, p.name AS product_name, p.unit,
                  u.full_name AS recorded_by_name,
                  po.po_reference, r.reception_sheet_number, s.slip_number AS issue_slip_number,
                  EXISTS(SELECT 1 FROM stock_movements rev WHERE rev.reversed_movement_id = m.id) AS is_reversed
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           JOIN users u ON u.id = m.recorded_by_user_id
           LEFT JOIN purchase_orders po ON po.id = m.related_po_id
           LEFT JOIN receptions r ON r.id = m.related_reception_id
           LEFT JOIN issue_slips s ON s.id = m.issue_slip_id
           ${whereSql}
           ORDER BY m.created_at DESC, m.id DESC
           LIMIT 500`
        )
        .all(...params) as Array<Record<string, unknown>>;

      res.json({
        movements: rows.map((r) => ({
          id: Number(r.id),
          reference: String(r.reference),
          productId: Number(r.product_id),
          productCode: String(r.product_code),
          productName: String(r.product_name),
          unit: String(r.unit),
          movementType: r.movement_type as MovementType,
          quantityDelta: Number(r.quantity_delta),
          previousStock: Number(r.previous_stock),
          resultingStock: Number(r.resulting_stock),
          createdAt: String(r.created_at),
          recordedByUserId: Number(r.recorded_by_user_id),
          recordedByName: String(r.recorded_by_name),
          reason: String(r.reason ?? ''),
          relatedPoId: r.related_po_id ? Number(r.related_po_id) : null,
          relatedPoReference: r.po_reference ? String(r.po_reference) : null,
          relatedReceptionId: r.related_reception_id ? Number(r.related_reception_id) : null,
          relatedReceptionSheet: r.reception_sheet_number ? String(r.reception_sheet_number) : null,
          issueSlipId: r.issue_slip_id ? Number(r.issue_slip_id) : null,
          issueSlipNumber: r.issue_slip_number ? String(r.issue_slip_number) : null,
          reversedMovementId: r.reversed_movement_id ? Number(r.reversed_movement_id) : null,
          isReversed: Number(r.is_reversed) === 1,
          isSample: Number(r.is_sample) === 1,
        })),
      });
    }
  );

  router.post('/movements', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const actor = req.authUser!;
      const { productId, movementType, quantity, adjustmentDirection, reason, idempotencyKey } =
        req.body ?? {};

      const type = String(movementType ?? '') as MovementType;
      if (!['ENTRY', 'EXIT', 'ADJUSTMENT'].includes(type)) {
        res.status(400).json({ error: 'Invalid movement type.' });
        return;
      }

      if (type === 'ENTRY' && !hasPermission(actor, 'movements.entry')) {
        res.status(403).json({ error: 'Permission denied for stock entries.' });
        return;
      }
      if (type === 'EXIT' && !hasPermission(actor, 'movements.exit')) {
        res.status(403).json({ error: 'Permission denied for stock exits.' });
        return;
      }
      if (type === 'ADJUSTMENT' && !hasPermission(actor, 'movements.adjust')) {
        res.status(403).json({ error: 'Unauthorized: stock adjustments require explicit permission.' });
        return;
      }

      const prodId = Number(productId);
      const qtyNum = Number(quantity);
      const cleanReason = String(reason ?? '').trim();

      if (!prodId || !Number.isFinite(qtyNum) || qtyNum <= 0) {
        res.status(400).json({ error: 'Product and a positive quantity are required.' });
        return;
      }
      if (!cleanReason) {
        res.status(400).json({ error: 'Reason or remarks is required for traceability.' });
        return;
      }

      let delta = qtyNum;
      if (type === 'EXIT') {
        delta = -qtyNum;
      } else if (type === 'ADJUSTMENT') {
        delta = adjustmentDirection === 'DECREASE' ? -qtyNum : qtyNum;
      }

      const created = runInTransaction((db) => {
        if (idempotencyKey) {
          const dup = db
            .prepare(`SELECT id FROM stock_movements WHERE idempotency_key = ?`)
            .get(String(idempotencyKey));
          if (dup) {
            throw new Error('Duplicate submission detected. Transaction already processed.');
          }
        }

        const prod = db
          .prepare(`SELECT id, product_code, name, current_stock, is_active, is_sample FROM products WHERE id = ?`)
          .get(prodId) as
          | {
              id: number;
              product_code: string;
              name: string;
              current_stock: number;
              is_active: number;
              is_sample: number;
            }
          | undefined;

        if (!prod) {
          throw new Error('Product not found.');
        }
        if (prod.is_active !== 1) {
          throw new Error('Cannot record stock movements for an inactive product.');
        }

        const prevStock = Number(prod.current_stock);
        const nextStock = Number((prevStock + delta).toFixed(4));
        if (nextStock < 0) {
          throw new Error(
            `Insufficient stock for ${prod.product_code}. Available: ${prevStock}, attempted change: ${delta}. Negative stock is prohibited.`
          );
        }

        const ref = nextSequentialRef('MOV', 'stock_movements', 'reference');
        const now = new Date().toISOString();

        const insert = db
          .prepare(
            `INSERT INTO stock_movements (
              reference, product_id, movement_type, quantity_delta, previous_stock, resulting_stock,
              created_at, recorded_by_user_id, reason, idempotency_key, is_sample
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            ref,
            prodId,
            type,
            delta,
            prevStock,
            nextStock,
            now,
            actor.id,
            cleanReason,
            idempotencyKey ? String(idempotencyKey) : null,
            prod.is_sample
          );

        db.prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`).run(
          nextStock,
          now,
          prodId
        );

        syncNotifications(db);

        logAudit(
          {
            userId: actor.id,
            username: actor.username,
            action: `STOCK_${type}`,
            entityType: 'STOCK_MOVEMENT',
            entityId: Number(insert.lastInsertRowid),
            details: `${ref}: ${prod.product_code} delta ${delta >= 0 ? '+' : ''}${delta} (${prevStock} -> ${nextStock}). Reason: ${cleanReason}`,
            ipAddress: getClientIp(req),
          },
          db
        );

        return { id: Number(insert.lastInsertRowid), reference: ref, resultingStock: nextStock };
      });

      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to record stock movement.',
      });
    }
  });

  router.post(
    '/movements/:id/reverse',
    requireAuth,
    requirePermission('movements.reverse'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const targetId = Number(req.params.id);
        const reason = String(req.body?.reason ?? '').trim();
        if (!reason) {
          res.status(400).json({ error: 'A reversal reason is required.' });
          return;
        }

        const result = runInTransaction((db) => {
          const orig = db
            .prepare(`SELECT * FROM stock_movements WHERE id = ?`)
            .get(targetId) as Record<string, unknown> | undefined;

          if (!orig) {
            throw new Error('Movement record not found.');
          }
          if (orig.related_reception_id) {
            throw new Error(
              'Reception-linked movements cannot be reversed directly; use an authorized Stock Adjustment if correction is required.'
            );
          }

          const alreadyReversed = db
            .prepare(`SELECT id FROM stock_movements WHERE reversed_movement_id = ?`)
            .get(targetId);
          if (alreadyReversed) {
            throw new Error('This movement has already been reversed.');
          }

          const prod = db
            .prepare(`SELECT id, product_code, current_stock, is_sample FROM products WHERE id = ?`)
            .get(Number(orig.product_id)) as {
            id: number;
            product_code: string;
            current_stock: number;
            is_sample: number;
          };

          const reversalDelta = -Number(orig.quantity_delta);
          const prevStock = Number(prod.current_stock);
          const nextStock = Number((prevStock + reversalDelta).toFixed(4));
          if (nextStock < 0) {
            throw new Error(
              `Cannot reverse ${String(orig.reference)}: resulting stock (${nextStock}) would become negative.`
            );
          }

          const ref = nextSequentialRef('REV', 'stock_movements', 'reference');
          const now = new Date().toISOString();

          const insert = db
            .prepare(
              `INSERT INTO stock_movements (
                reference, product_id, movement_type, quantity_delta, previous_stock, resulting_stock,
                created_at, recorded_by_user_id, reason, reversed_movement_id, is_sample
              ) VALUES (?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              ref,
              prod.id,
              reversalDelta,
              prevStock,
              nextStock,
              now,
              actor.id,
              `Reversal of ${String(orig.reference)}: ${reason}`,
              targetId,
              prod.is_sample
            );

          db.prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`).run(
            nextStock,
            now,
            prod.id
          );

          syncNotifications(db);

          logAudit(
            {
              userId: actor.id,
              username: actor.username,
              action: 'STOCK_MOVEMENT_REVERSED',
              entityType: 'STOCK_MOVEMENT',
              entityId: Number(insert.lastInsertRowid),
              details: `Reversed ${String(orig.reference)} via ${ref} (${prevStock} -> ${nextStock})`,
              ipAddress: getClientIp(req),
            },
            db
          );

          return { reference: ref, resultingStock: nextStock };
        });

        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to reverse movement.',
        });
      }
    }
  );

  // ================= STOCK ISSUE / SALES SLIPS =================
  function getIssueSlipById(id: number): IssueSlip | null {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT s.*, u.full_name AS recorded_by_name
         FROM issue_slips s
         JOIN users u ON u.id = s.recorded_by_user_id
         WHERE s.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!row) return null;

    const items = db
      .prepare(`SELECT * FROM issue_slip_items WHERE issue_slip_id = ? ORDER BY id ASC`)
      .all(id) as Array<Record<string, unknown>>;

    return {
      id: Number(row.id),
      slipNumber: String(row.slip_number),
      issueDate: String(row.issue_date),
      branchName: String(row.branch_name),
      documentType: String(row.document_type),
      transactionStatus: String(row.transaction_status),
      clientNumber: String(row.client_number),
      clientName: String(row.client_name),
      clientAddress: String(row.client_address),
      clientPhone: String(row.client_phone),
      sellerName: String(row.seller_name),
      depotType: String(row.depot_type),
      remarks: String(row.remarks),
      totalArticles: Number(row.total_articles),
      totalAmount: Number(row.total_amount),
      balanceDue: Number(row.balance_due),
      currencyCode: String(row.currency_code),
      showFinancials: Number(row.show_financials) === 1,
      recordedByUserId: Number(row.recorded_by_user_id),
      recordedByName: String(row.recorded_by_name),
      isSample: Number(row.is_sample) === 1,
      createdAt: String(row.created_at),
      items: items.map((it) => ({
        id: Number(it.id),
        issueSlipId: Number(it.issue_slip_id),
        productId: Number(it.product_id),
        productCode: String(it.product_code),
        location: String(it.location),
        description: String(it.description),
        category: String(it.category),
        quantity: Number(it.quantity),
        unitPrice: Number(it.unit_price),
        totalPrice: Number(it.total_price),
      })),
    };
  }

  router.get(
    '/issue-slips',
    requireAuth,
    requirePermission('movements.view'),
    (_req, res) => {
      const db = getDb();
      const rows = db
        .prepare(`SELECT id FROM issue_slips ORDER BY created_at DESC, id DESC LIMIT 200`)
        .all() as Array<{ id: number }>;
      const slips = rows
        .map((r) => getIssueSlipById(r.id))
        .filter((s): s is IssueSlip => Boolean(s));
      res.json({ issueSlips: slips });
    }
  );

  router.get(
    '/issue-slips/:id',
    requireAuth,
    requirePermission('movements.view'),
    (req, res) => {
      const slip = getIssueSlipById(Number(req.params.id));
      if (!slip) {
        res.status(404).json({ error: 'Issue slip not found.' });
        return;
      }
      res.json({ issueSlip: slip });
    }
  );

  router.post(
    '/issue-slips',
    requireAuth,
    requirePermission('movements.exit'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const settings = getSettings();
        const {
          slipNumber,
          issueDate,
          branchName,
          documentType,
          transactionStatus,
          clientNumber,
          clientName,
          clientAddress,
          clientPhone,
          sellerName,
          depotType,
          remarks,
          balanceDue,
          items,
        } = req.body ?? {};

        if (!Array.isArray(items) || items.length === 0) {
          res.status(400).json({ error: 'At least one item line is required.' });
          return;
        }

        const cleanSlipNumber =
          String(slipNumber ?? '').trim() ||
          nextSequentialRef('FICHE', 'issue_slips', 'slip_number');

        const createdId = runInTransaction((db) => {
          const dup = db
            .prepare(`SELECT id FROM issue_slips WHERE slip_number = ?`)
            .get(cleanSlipNumber);
          if (dup) {
            throw new Error(`Slip number "${cleanSlipNumber}" already exists.`);
          }

          let totalAmount = 0;
          let anySample = false;

          const preparedItems: Array<{
            productId: number;
            productCode: string;
            location: string;
            description: string;
            category: string;
            qty: number;
            unitPrice: number;
            totalPrice: number;
            prevStock: number;
            nextStock: number;
          }> = [];

          for (const rawItem of items) {
            const pid = Number(rawItem.productId);
            const qty = Number(rawItem.quantity);
            if (!pid || !Number.isFinite(qty) || qty <= 0) {
              throw new Error('Each slip item must reference a product and positive quantity.');
            }
            const prod = db
              .prepare(`SELECT * FROM products WHERE id = ?`)
              .get(pid) as Record<string, unknown> | undefined;
            if (!prod) throw new Error('Selected product not found.');
            if (Number(prod.is_active) !== 1) {
              throw new Error(`Product ${String(prod.product_code)} is inactive.`);
            }
            if (Number(prod.is_sample) === 1) anySample = true;

            const prevStock = Number(prod.current_stock);
            const nextStock = Number((prevStock - qty).toFixed(4));
            if (nextStock < 0) {
              throw new Error(
                `Insufficient stock for ${String(prod.product_code)}. Available: ${prevStock}, requested: ${qty}.`
              );
            }

            const uPrice = settings.enableFinancialFields
              ? Number(rawItem.unitPrice ?? prod.unit_price ?? 0)
              : 0;
            const tPrice = Number((uPrice * qty).toFixed(2));
            totalAmount += tPrice;

            preparedItems.push({
              productId: pid,
              productCode: String(prod.product_code),
              location: String(prod.storage_location ?? ''),
              description: String(prod.name),
              category: String(prod.category),
              qty,
              unitPrice: uPrice,
              totalPrice: tPrice,
              prevStock,
              nextStock,
            });

            // Reserve stock immediately inside transaction for duplicate line safety
            db.prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`).run(
              nextStock,
              new Date().toISOString(),
              pid
            );
          }

          const now = new Date().toISOString();
          const finalTotal = Number(totalAmount.toFixed(2));
          const finalBalance = settings.enableFinancialFields
            ? Number(balanceDue ?? finalTotal)
            : 0;

          const slipRes = db
            .prepare(
              `INSERT INTO issue_slips (
                slip_number, issue_date, branch_name, document_type, transaction_status,
                client_number, client_name, client_address, client_phone, seller_name, depot_type,
                remarks, total_articles, total_amount, balance_due, currency_code, show_financials,
                recorded_by_user_id, is_sample, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              cleanSlipNumber,
              String(issueDate ?? now.slice(0, 10)),
              String(branchName ?? settings.branchName),
              String(documentType ?? 'Stock Issue / Sales Slip'),
              String(transactionStatus ?? 'ISSUED'),
              String(clientNumber ?? '').trim(),
              String(clientName ?? '').trim(),
              String(clientAddress ?? '').trim(),
              String(clientPhone ?? '').trim(),
              String(sellerName ?? actor.fullName).trim(),
              String(depotType ?? '').trim(),
              String(remarks ?? '').trim(),
              preparedItems.length,
              finalTotal,
              finalBalance,
              settings.currencyCode,
              settings.enableFinancialFields ? 1 : 0,
              actor.id,
              anySample ? 1 : 0,
              now
            );

          const slipId = Number(slipRes.lastInsertRowid);

          const insertLine = db.prepare(
            `INSERT INTO issue_slip_items (
              issue_slip_id, product_id, product_code, location, description, category, quantity, unit_price, total_price
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          const insertMove = db.prepare(
            `INSERT INTO stock_movements (
              reference, product_id, movement_type, quantity_delta, previous_stock, resulting_stock,
              created_at, recorded_by_user_id, reason, issue_slip_id, is_sample
            ) VALUES (?, ?, 'EXIT', ?, ?, ?, ?, ?, ?, ?, ?)`
          );

          for (const item of preparedItems) {
            insertLine.run(
              slipId,
              item.productId,
              item.productCode,
              item.location,
              item.description,
              item.category,
              item.qty,
              item.unitPrice,
              item.totalPrice
            );
            const movRef = nextSequentialRef('MOV', 'stock_movements', 'reference');
            insertMove.run(
              movRef,
              item.productId,
              -item.qty,
              item.prevStock,
              item.nextStock,
              now,
              actor.id,
              `Issued via ${cleanSlipNumber}${clientName ? ` to ${clientName}` : ''}`,
              slipId,
              anySample ? 1 : 0
            );
          }

          syncNotifications(db);

          logAudit(
            {
              userId: actor.id,
              username: actor.username,
              action: 'ISSUE_SLIP_CREATED',
              entityType: 'ISSUE_SLIP',
              entityId: slipId,
              details: `Created slip ${cleanSlipNumber} (${preparedItems.length} item(s))`,
              ipAddress: getClientIp(req),
            },
            db
          );

          return slipId;
        });

        res.status(201).json({ issueSlip: getIssueSlipById(createdId) });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to create issue slip.',
        });
      }
    }
  );

  router.get(
    '/issue-slips/:id/export/:format',
    requireAuth,
    requirePermission('movements.view'),
    async (req, res) => {
      const slip = getIssueSlipById(Number(req.params.id));
      if (!slip) {
        res.status(404).json({ error: 'Issue slip not found.' });
        return;
      }
      const settings = getSettings();
      const format = req.params.format.toLowerCase();
      if (format === 'pdf') {
        const buf = await generateIssueSlipPdf(slip, settings);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="PHIFA_IssueSlip_${slip.slipNumber}.pdf"`
        );
        res.send(buf);
        return;
      }
      if (format === 'xlsx') {
        const buf = await generateIssueSlipExcel(slip, settings);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="PHIFA_IssueSlip_${slip.slipNumber}.xlsx"`
        );
        res.send(buf);
        return;
      }
      res.status(400).json({ error: 'Unsupported export format.' });
    }
  );

  // ================= PURCHASE ORDERS =================
  function loadPurchaseOrders(filters?: {
    search?: string;
    status?: string;
    overdueOnly?: boolean;
    poId?: number;
  }): PurchaseOrder[] {
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.poId) {
      where.push(`po.id = ?`);
      params.push(filters.poId);
    }
    if (filters?.search) {
      where.push(`(po.po_reference LIKE ? OR po.supplier_name LIKE ? OR po.remarks LIKE ?)`);
      params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
    }
    if (filters?.status && filters.status !== 'all') {
      where.push(`po.status = ?`);
      params.push(filters.status);
    }
    if (filters?.overdueOnly) {
      where.push(`po.status IN ('Pending', 'Partially Received') AND po.expected_delivery_date < ?`);
      params.push(today);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const poRows = db
      .prepare(
        `SELECT po.*, u.full_name AS created_by_name
         FROM purchase_orders po
         JOIN users u ON u.id = po.created_by_user_id
         ${whereSql}
         ORDER BY po.created_at DESC, po.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const lineStmt = db.prepare(
      `SELECT l.*, p.product_code, p.name AS product_name, p.unit
       FROM purchase_order_lines l
       JOIN products p ON p.id = l.product_id
       WHERE l.po_id = ?
       ORDER BY l.id ASC`
    );

    return poRows.map((r) => {
      const poId = Number(r.id);
      const rawLines = lineStmt.all(poId) as Array<Record<string, unknown>>;
      const lines = rawLines.map((l) => {
        const ordered = Number(l.qty_ordered);
        const received = Number(l.qty_received);
        return {
          id: Number(l.id),
          poId,
          productId: Number(l.product_id),
          productCode: String(l.product_code),
          productName: String(l.product_name),
          unit: String(l.unit),
          qtyOrdered: ordered,
          qtyReceived: received,
          qtyRemaining: Math.max(0, Number((ordered - received).toFixed(4))),
        };
      });

      const totalOrdered = lines.reduce((acc, l) => acc + l.qtyOrdered, 0);
      const totalReceived = lines.reduce((acc, l) => acc + l.qtyReceived, 0);
      const totalRemaining = Math.max(0, Number((totalOrdered - totalReceived).toFixed(4)));
      const status = String(r.status) as PurchaseOrderStatus;
      const expectedDate = String(r.expected_delivery_date);
      const isOverdue =
        (status === 'Pending' || status === 'Partially Received') &&
        Boolean(expectedDate) &&
        expectedDate < today;

      return {
        id: poId,
        poReference: String(r.po_reference),
        supplierName: String(r.supplier_name ?? ''),
        supplierContact: String(r.supplier_contact ?? ''),
        orderDate: String(r.order_date),
        expectedDeliveryDate: expectedDate,
        status,
        isOverdue,
        remarks: String(r.remarks ?? ''),
        createdByUserId: Number(r.created_by_user_id),
        createdByName: String(r.created_by_name),
        createdAt: String(r.created_at),
        totalOrdered,
        totalReceived,
        totalRemaining,
        isSample: Number(r.is_sample) === 1,
        lines,
      };
    });
  }

  router.get(
    '/purchase-orders',
    requireAuth,
    requirePermission('po.view'),
    (req, res) => {
      const search = String(req.query.search ?? '').trim();
      const status = String(req.query.status ?? 'all');
      const overdueOnly = req.query.overdue === 'true';
      const orders = loadPurchaseOrders({ search, status, overdueOnly });
      res.json({ purchaseOrders: orders });
    }
  );

  router.get(
    '/purchase-orders/:id',
    requireAuth,
    requirePermission('po.view'),
    (req, res) => {
      const id = Number(req.params.id);
      const orders = loadPurchaseOrders({ poId: id });
      if (orders.length === 0) {
        res.status(404).json({ error: 'Purchase order not found.' });
        return;
      }
      const db = getDb();
      const receptions = db
        .prepare(
          `SELECT r.*, po.po_reference, p.product_code, p.name AS product_name, p.unit,
                  u.full_name AS recorded_by_name
           FROM receptions r
           JOIN purchase_orders po ON po.id = r.po_id
           JOIN products p ON p.id = r.product_id
           JOIN users u ON u.id = r.recorded_by_user_id
           WHERE r.po_id = ?
           ORDER BY r.reception_date DESC, r.id DESC`
        )
        .all(id);
      res.json({ purchaseOrder: orders[0], receptions });
    }
  );

  router.post(
    '/purchase-orders',
    requireAuth,
    requirePermission('po.manage'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const {
          poReference,
          supplierName,
          supplierContact,
          orderDate,
          expectedDeliveryDate,
          remarks,
          lines,
        } = req.body ?? {};

        const cleanRef =
          String(poReference ?? '').trim().toUpperCase() ||
          nextSequentialRef('PO', 'purchase_orders', 'po_reference');

        if (!Array.isArray(lines) || lines.length === 0) {
          res.status(400).json({ error: 'At least one product line is required.' });
          return;
        }
        if (!expectedDeliveryDate) {
          res.status(400).json({ error: 'Expected delivery date is required.' });
          return;
        }

        const poId = runInTransaction((db) => {
          const dup = db
            .prepare(`SELECT id FROM purchase_orders WHERE po_reference = ?`)
            .get(cleanRef);
          if (dup) {
            throw new Error(`Purchase order reference "${cleanRef}" already exists.`);
          }

          const now = new Date().toISOString();
          const insertPo = db
            .prepare(
              `INSERT INTO purchase_orders (
                po_reference, supplier_name, supplier_contact, order_date, expected_delivery_date,
                status, remarks, created_by_user_id, is_sample, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?, 0, ?, ?)`
            )
            .run(
              cleanRef,
              String(supplierName ?? '').trim(),
              String(supplierContact ?? '').trim(),
              String(orderDate ?? now.slice(0, 10)),
              String(expectedDeliveryDate),
              String(remarks ?? '').trim(),
              actor.id,
              now,
              now
            );

          const newPoId = Number(insertPo.lastInsertRowid);
          const insertLine = db.prepare(
            `INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received)
             VALUES (?, ?, ?, 0)`
          );

          const seenProducts = new Set<number>();
          for (const line of lines) {
            const pid = Number(line.productId);
            const qty = Number(line.qtyOrdered);
            if (!pid || !Number.isFinite(qty) || qty <= 0) {
              throw new Error('Each PO line must specify a product and positive quantity.');
            }
            if (seenProducts.has(pid)) {
              throw new Error('Duplicate product in the same purchase order. Combine quantities onto one line.');
            }
            seenProducts.add(pid);
            const prod = db
              .prepare(`SELECT id, is_active FROM products WHERE id = ?`)
              .get(pid) as { id: number; is_active: number } | undefined;
            if (!prod) throw new Error('Selected product not found.');
            if (prod.is_active !== 1) throw new Error('Cannot order an inactive product.');
            insertLine.run(newPoId, pid, qty);
          }

          syncNotifications(db);

          logAudit(
            {
              userId: actor.id,
              username: actor.username,
              action: 'PO_CREATED',
              entityType: 'PURCHASE_ORDER',
              entityId: newPoId,
              details: `Created PO ${cleanRef} (${lines.length} line(s), expected ${expectedDeliveryDate})`,
              ipAddress: getClientIp(req),
            },
            db
          );

          return newPoId;
        });

        res.status(201).json({ purchaseOrder: loadPurchaseOrders({ poId })[0] });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to create purchase order.',
        });
      }
    }
  );

  router.post(
    '/purchase-orders/:id/cancel',
    requireAuth,
    requirePermission('po.cancel'),
    (req: AuthenticatedRequest, res) => {
      const actor = req.authUser!;
      const id = Number(req.params.id);
      const reason = String(req.body?.reason ?? '').trim();

      const db = getDb();
      const po = db
        .prepare(`SELECT id, po_reference, status, remarks FROM purchase_orders WHERE id = ?`)
        .get(id) as
        | { id: number; po_reference: string; status: string; remarks: string }
        | undefined;

      if (!po) {
        res.status(404).json({ error: 'Purchase order not found.' });
        return;
      }
      if (po.status === 'Completed' || po.status === 'Cancelled') {
        res.status(400).json({ error: `Cannot cancel a ${po.status} purchase order.` });
        return;
      }

      const now = new Date().toISOString();
      const nextRemarks = reason
        ? `${po.remarks ? po.remarks + ' | ' : ''}Cancelled: ${reason}`
        : po.remarks;

      db.prepare(
        `UPDATE purchase_orders SET status = 'Cancelled', remarks = ?, updated_at = ? WHERE id = ?`
      ).run(nextRemarks, now, id);

      syncNotifications(db);

      logAudit({
        userId: actor.id,
        username: actor.username,
        action: 'PO_CANCELLED',
        entityType: 'PURCHASE_ORDER',
        entityId: id,
        details: `Cancelled PO ${po.po_reference}${reason ? `. Reason: ${reason}` : ''}`,
        ipAddress: getClientIp(req),
      });

      res.json({ purchaseOrder: loadPurchaseOrders({ poId: id })[0] });
    }
  );

  // ================= RECEPTIONS =================
  function mapReceptionRow(r: Record<string, unknown>): ReceptionRecord {
    return {
      id: Number(r.id),
      receptionSheetNumber: String(r.reception_sheet_number),
      poId: Number(r.po_id),
      poReference: String(r.po_reference),
      poLineId: Number(r.po_line_id),
      productId: Number(r.product_id),
      productCode: String(r.product_code),
      productName: String(r.product_name),
      unit: String(r.unit),
      receptionDate: String(r.reception_date),
      qtyReceived: Number(r.qty_received),
      qtyExpectedFromOrder: Number(r.qty_expected_from_order),
      qtyReceivedToDate: Number(r.qty_received_to_date),
      qtyRemaining: Number(r.qty_remaining),
      receivedBy: String(r.received_by),
      recordedByUserId: Number(r.recorded_by_user_id),
      recordedByName: String(r.recorded_by_name),
      remarks: String(r.remarks ?? ''),
      overReceiveAuthorized: Number(r.over_receive_authorized) === 1,
      isSample: Number(r.is_sample) === 1,
      createdAt: String(r.created_at),
    };
  }

  router.get(
    '/receptions',
    requireAuth,
    requirePermission('receptions.view'),
    (req, res) => {
      const search = String(req.query.search ?? '').trim();
      const poReference = String(req.query.poReference ?? '').trim();
      const receivedBy = String(req.query.receivedBy ?? '').trim();
      const recordedBy = String(req.query.recordedBy ?? '').trim();
      const dateFrom = String(req.query.dateFrom ?? '').trim();
      const dateTo = String(req.query.dateTo ?? '').trim();

      const db = getDb();
      const where: string[] = [];
      const params: Array<string | number> = [];

      if (search) {
        where.push(
          `(r.reception_sheet_number LIKE ? OR p.product_code LIKE ? OR p.name LIKE ? OR po.po_reference LIKE ? OR r.received_by LIKE ? OR u.full_name LIKE ?)`
        );
        params.push(
          `%${search}%`,
          `%${search}%`,
          `%${search}%`,
          `%${search}%`,
          `%${search}%`,
          `%${search}%`
        );
      }
      if (poReference) {
        where.push(`po.po_reference LIKE ?`);
        params.push(`%${poReference}%`);
      }
      if (receivedBy) {
        where.push(`r.received_by LIKE ?`);
        params.push(`%${receivedBy}%`);
      }
      if (recordedBy) {
        where.push(`u.full_name LIKE ?`);
        params.push(`%${recordedBy}%`);
      }
      if (dateFrom) {
        where.push(`r.reception_date >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push(`r.reception_date <= ?`);
        params.push(dateTo);
      }

      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT r.*, po.po_reference, p.product_code, p.name AS product_name, p.unit,
                  u.full_name AS recorded_by_name
           FROM receptions r
           JOIN purchase_orders po ON po.id = r.po_id
           JOIN products p ON p.id = r.product_id
           JOIN users u ON u.id = r.recorded_by_user_id
           ${whereSql}
           ORDER BY r.reception_date DESC, r.id DESC
           LIMIT 500`
        )
        .all(...params) as Array<Record<string, unknown>>;

      res.json({ receptions: rows.map(mapReceptionRow) });
    }
  );

  router.post(
    '/receptions',
    requireAuth,
    requirePermission('receptions.create'),
    (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const settings = getSettings();
        const {
          receptionSheetNumber,
          poId,
          poLineId,
          receptionDate,
          qtyReceived,
          receivedBy,
          remarks,
          overReceiveAuthorized,
          idempotencyKey,
        } = req.body ?? {};

        const sheetNo = String(receptionSheetNumber ?? '').trim();
        const physicalReceiver = String(receivedBy ?? '').trim();
        const qtyNum = Number(qtyReceived);
        const targetPoId = Number(poId);
        const targetLineId = Number(poLineId);
        const recDate = String(receptionDate ?? new Date().toISOString().slice(0, 10)).trim();

        if (!sheetNo) {
          res.status(400).json({ error: 'Reception sheet number is required.' });
          return;
        }
        if (!physicalReceiver) {
          res.status(400).json({ error: '"Received by" (physical receiver) is required.' });
          return;
        }
        if (!targetPoId || !targetLineId || !Number.isFinite(qtyNum) || qtyNum <= 0) {
          res.status(400).json({ error: 'Valid purchase order line and positive received quantity are required.' });
          return;
        }

        const createdId = runInTransaction((db) => {
          if (idempotencyKey) {
            const dupKey = db
              .prepare(`SELECT id FROM receptions WHERE idempotency_key = ?`)
              .get(String(idempotencyKey));
            if (dupKey) {
              throw new Error('Duplicate reception submission detected. Already processed.');
            }
          }

          const dupSheet = db
            .prepare(
              `SELECT id FROM receptions WHERE reception_sheet_number = ? AND po_line_id = ?`
            )
            .get(sheetNo, targetLineId);
          if (dupSheet) {
            throw new Error(
              `Reception sheet "${sheetNo}" has already been processed for this order line.`
            );
          }

          const po = db
            .prepare(`SELECT id, po_reference, status, is_sample FROM purchase_orders WHERE id = ?`)
            .get(targetPoId) as
            | { id: number; po_reference: string; status: string; is_sample: number }
            | undefined;

          if (!po) throw new Error('Purchase order not found.');
          if (po.status === 'Cancelled' || po.status === 'Completed') {
            throw new Error(`Cannot record reception for a ${po.status} purchase order.`);
          }

          const line = db
            .prepare(
              `SELECT l.id, l.product_id, l.qty_ordered, l.qty_received, p.product_code, p.name, p.current_stock
               FROM purchase_order_lines l
               JOIN products p ON p.id = l.product_id
               WHERE l.id = ? AND l.po_id = ?`
            )
            .get(targetLineId, targetPoId) as
            | {
                id: number;
                product_id: number;
                qty_ordered: number;
                qty_received: number;
                product_code: string;
                name: string;
                current_stock: number;
              }
            | undefined;

          if (!line) throw new Error('Purchase order line not found.');

          // Recompute exact received to date from reception history
          const sumRow = db
            .prepare(
              `SELECT COALESCE(SUM(qty_received), 0) AS received_sum
               FROM receptions WHERE po_line_id = ?`
            )
            .get(targetLineId) as { received_sum: number };

          const receivedBefore = Number(sumRow.received_sum);
          const ordered = Number(line.qty_ordered);
          const remainingBefore = Math.max(0, ordered - receivedBefore);
          const isOverReceive = qtyNum > remainingBefore;

          if (isOverReceive) {
            if (!settings.allowOverReceiveWithAuth) {
              throw new Error(
                `Quantity received (${qtyNum}) exceeds remaining ordered quantity (${remainingBefore}). Over-receiving is disabled in Settings.`
              );
            }
            if (!hasPermission(actor, 'receptions.over_receive') || !overReceiveAuthorized) {
              throw new Error(
                `Quantity received (${qtyNum}) exceeds remaining ordered quantity (${remainingBefore}). Explicit over-receive authorization is required.`
              );
            }
          }

          const receivedToDate = Number((receivedBefore + qtyNum).toFixed(4));
          const remainingAfter = Math.max(0, Number((ordered - receivedToDate).toFixed(4)));
          const now = new Date().toISOString();

          const recInsert = db
            .prepare(
              `INSERT INTO receptions (
                reception_sheet_number, po_id, po_line_id, product_id, reception_date,
                qty_received, qty_expected_from_order, qty_received_to_date, qty_remaining,
                received_by, recorded_by_user_id, remarks, over_receive_authorized, idempotency_key,
                is_sample, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              sheetNo,
              targetPoId,
              targetLineId,
              line.product_id,
              recDate,
              qtyNum,
              ordered,
              receivedToDate,
              remainingAfter,
              physicalReceiver,
              actor.id,
              String(remarks ?? '').trim(),
              isOverReceive ? 1 : 0,
              idempotencyKey ? String(idempotencyKey) : null,
              po.is_sample,
              now
            );

          const recId = Number(recInsert.lastInsertRowid);

          // Update line qty_received strictly from reception records
          db.prepare(`UPDATE purchase_order_lines SET qty_received = ? WHERE id = ?`).run(
            receivedToDate,
            targetLineId
          );

          // Evaluate all lines of the PO to determine new PO status
          const allLines = db
            .prepare(`SELECT qty_ordered, qty_received FROM purchase_order_lines WHERE po_id = ?`)
            .all(targetPoId) as Array<{ qty_ordered: number; qty_received: number }>;

          const allDone = allLines.every((l) => Number(l.qty_received) >= Number(l.qty_ordered));
          const anyReceived = allLines.some((l) => Number(l.qty_received) > 0);
          const nextPoStatus: PurchaseOrderStatus = allDone
            ? 'Completed'
            : anyReceived
              ? 'Partially Received'
              : 'Pending';

          db.prepare(`UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?`).run(
            nextPoStatus,
            now,
            targetPoId
          );

          // Increase product stock via ENTRY movement exactly once
          const prevStock = Number(line.current_stock);
          const nextStock = Number((prevStock + qtyNum).toFixed(4));
          const movRef = nextSequentialRef('MOV', 'stock_movements', 'reference');

          db.prepare(
            `INSERT INTO stock_movements (
              reference, product_id, movement_type, quantity_delta, previous_stock, resulting_stock,
              created_at, recorded_by_user_id, reason, related_po_id, related_reception_id, is_sample
            ) VALUES (?, ?, 'ENTRY', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            movRef,
            line.product_id,
            qtyNum,
            prevStock,
            nextStock,
            now,
            actor.id,
            `Reception ${sheetNo} for ${po.po_reference} (Received by: ${physicalReceiver})`,
            targetPoId,
            recId,
            po.is_sample
          );

          db.prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`).run(
            nextStock,
            now,
            line.product_id
          );

          syncNotifications(db);

          logAudit(
            {
              userId: actor.id,
              username: actor.username,
              action: 'RECEPTION_VALIDATED',
              entityType: 'RECEPTION',
              entityId: recId,
              details: `Sheet ${sheetNo} | PO ${po.po_reference} | ${line.product_code} +${qtyNum} | Received by ${physicalReceiver} | PO status -> ${nextPoStatus}`,
              ipAddress: getClientIp(req),
            },
            db
          );

          return recId;
        });

        const db = getDb();
        const row = db
          .prepare(
            `SELECT r.*, po.po_reference, p.product_code, p.name AS product_name, p.unit,
                    u.full_name AS recorded_by_name
             FROM receptions r
             JOIN purchase_orders po ON po.id = r.po_id
             JOIN products p ON p.id = r.product_id
             JOIN users u ON u.id = r.recorded_by_user_id
             WHERE r.id = ?`
          )
          .get(createdId) as Record<string, unknown>;

        res.status(201).json({ reception: mapReceptionRow(row) });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to register reception.',
        });
      }
    }
  );

  router.get(
    '/receptions/:id/export/:format',
    requireAuth,
    requirePermission('receptions.view'),
    async (req, res) => {
      const id = Number(req.params.id);
      const db = getDb();
      const row = db
        .prepare(
          `SELECT r.*, po.po_reference, p.product_code, p.name AS product_name, p.unit,
                  u.full_name AS recorded_by_name
           FROM receptions r
           JOIN purchase_orders po ON po.id = r.po_id
           JOIN products p ON p.id = r.product_id
           JOIN users u ON u.id = r.recorded_by_user_id
           WHERE r.id = ?`
        )
        .get(id) as Record<string, unknown> | undefined;

      if (!row) {
        res.status(404).json({ error: 'Reception record not found.' });
        return;
      }

      const reception = mapReceptionRow(row);
      const settings = getSettings();
      const format = req.params.format.toLowerCase();

      if (format === 'pdf') {
        const buf = await generateReceptionPdf(reception, settings);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="PHIFA_Reception_${reception.receptionSheetNumber}.pdf"`
        );
        res.send(buf);
        return;
      }
      if (format === 'xlsx') {
        const buf = await generateReceptionExcel(reception, settings);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="PHIFA_Reception_${reception.receptionSheetNumber}.xlsx"`
        );
        res.send(buf);
        return;
      }
      res.status(400).json({ error: 'Unsupported export format.' });
    }
  );

  // ================= NOTIFICATIONS =================
  router.get(
    '/notifications',
    requireAuth,
    requirePermission('notifications.view'),
    (_req, res) => {
      const db = getDb();
      syncNotifications(db);
      const active = db
        .prepare(
          `SELECT * FROM notifications WHERE is_resolved = 0
           ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END, created_at DESC`
        )
        .all();
      const resolved = db
        .prepare(
          `SELECT * FROM notifications WHERE is_resolved = 1 ORDER BY resolved_at DESC LIMIT 50`
        )
        .all();
      res.json({ active, resolved });
    }
  );

  // ================= REPORTS & ANALYTICS (A-H) =================
  function buildReportDataset(
    reportType: string,
    query: Record<string, unknown>,
    actorName: string
  ): ReportExportPayload {
    const db = getDb();
    const settings = getSettings();
    const dateFrom = String(query.dateFrom ?? '').trim();
    const dateTo = String(query.dateTo ?? '').trim();
    const category = String(query.category ?? '').trim();
    const productId = Number(query.productId ?? 0);
    const userId = Number(query.userId ?? 0);
    const movementType = String(query.movementType ?? '').trim();
    const status = String(query.status ?? '').trim();
    const sheetNumber = String(query.receptionSheetNumber ?? '').trim();
    const poReference = String(query.poReference ?? '').trim();
    const days = Math.min(365, Math.max(1, Number(query.days ?? 30)));
    const periodLabel =
      dateFrom || dateTo
        ? `${dateFrom || 'Start'} to ${dateTo || 'Present'}`
        : reportType === 'most-requested'
          ? `Last ${days} Days`
          : 'All Records';
    const generatedAt = new Date().toISOString();

    if (reportType === 'inventory') {
      const where: string[] = [];
      const params: Array<string | number> = [];
      if (category && category !== 'all') {
        where.push(`category = ?`);
        params.push(category);
      }
      if (productId > 0) {
        where.push(`id = ?`);
        params.push(productId);
      }
      if (status === 'active') where.push(`is_active = 1`);
      else if (status === 'inactive') where.push(`is_active = 0`);

      const rows = db
        .prepare(
          `SELECT * FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY product_code ASC`
        )
        .all(...params) as Array<Record<string, unknown>>;

      const mapped = rows.map((r) => ({
        productCode: String(r.product_code),
        name: String(r.name),
        category: String(r.category),
        currentStock: Number(r.current_stock),
        minThreshold: Number(r.min_threshold),
        criticalThreshold: Number(r.critical_threshold),
        storageLocation: String(r.storage_location ?? ''),
        activeStatus: Number(r.is_active) === 1 ? 'Active' : 'Inactive',
      }));
      const totalStock = mapped.reduce((s, r) => s + r.currentStock, 0);

      return {
        title: 'A. Inventory Report',
        subtitle: `Filter: Category=${category || 'All'}, Status=${status || 'All'}`,
        periodLabel,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: true,
        columns: [
          { key: 'productCode', header: 'Product Code', width: 16 },
          { key: 'name', header: 'Product Name', width: 32 },
          { key: 'category', header: 'Category', width: 18 },
          { key: 'currentStock', header: 'Available Qty', width: 14, align: 'right', numFmt: '#,##0.##' },
          { key: 'minThreshold', header: 'Min Threshold', width: 14, align: 'right', numFmt: '#,##0.##' },
          { key: 'criticalThreshold', header: 'Critical Threshold', width: 16, align: 'right', numFmt: '#,##0.##' },
          { key: 'storageLocation', header: 'Storage Location', width: 16 },
          { key: 'activeStatus', header: 'Status', width: 12 },
        ],
        rows: mapped,
        summaryPairs: [
          { label: 'Total Products', value: mapped.length },
          { label: 'Total Available Units', value: totalStock },
        ],
      };
    }

    if (reportType === 'movements') {
      const where: string[] = [];
      const params: Array<string | number> = [];
      if (dateFrom) {
        where.push(`substr(m.created_at, 1, 10) >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push(`substr(m.created_at, 1, 10) <= ?`);
        params.push(dateTo);
      }
      if (productId > 0) {
        where.push(`m.product_id = ?`);
        params.push(productId);
      }
      if (userId > 0) {
        where.push(`m.recorded_by_user_id = ?`);
        params.push(userId);
      }
      if (movementType && movementType !== 'all') {
        where.push(`m.movement_type = ?`);
        params.push(movementType);
      }

      const rows = db
        .prepare(
          `SELECT m.reference, m.created_at, p.product_code, p.name AS product_name,
                  m.movement_type, m.quantity_delta, u.full_name AS user_name, m.reason
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           JOIN users u ON u.id = m.recorded_by_user_id
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY m.created_at DESC`
        )
        .all(...params) as Array<Record<string, unknown>>;

      const mapped = rows.map((r) => ({
        reference: String(r.reference),
        date: String(r.created_at).slice(0, 19).replace('T', ' '),
        product: `${String(r.product_code)} — ${String(r.product_name)}`,
        movementType: String(r.movement_type),
        quantity: Number(r.quantity_delta),
        user: String(r.user_name),
        remarks: String(r.reason ?? ''),
      }));

      return {
        title: 'B. Stock Movement Report',
        subtitle: `Movement Type: ${movementType || 'All'}`,
        periodLabel,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: true,
        columns: [
          { key: 'reference', header: 'Movement Ref', width: 18 },
          { key: 'date', header: 'Date & Time', width: 20 },
          { key: 'product', header: 'Product', width: 32 },
          { key: 'movementType', header: 'Type', width: 13 },
          { key: 'quantity', header: 'Qty Delta', width: 12, align: 'right', numFmt: '+#,##0.##;-#,##0.##;0' },
          { key: 'user', header: 'Responsible User', width: 20 },
          { key: 'remarks', header: 'Remarks', width: 32 },
        ],
        rows: mapped,
        summaryPairs: [{ label: 'Total Movements', value: mapped.length }],
      };
    }

    if (reportType === 'receptions') {
      const where: string[] = [];
      const params: Array<string | number> = [];
      if (dateFrom) {
        where.push(`r.reception_date >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push(`r.reception_date <= ?`);
        params.push(dateTo);
      }
      if (productId > 0) {
        where.push(`r.product_id = ?`);
        params.push(productId);
      }
      if (sheetNumber) {
        where.push(`r.reception_sheet_number LIKE ?`);
        params.push(`%${sheetNumber}%`);
      }
      if (poReference) {
        where.push(`po.po_reference LIKE ?`);
        params.push(`%${poReference}%`);
      }

      const rows = db
        .prepare(
          `SELECT r.*, po.po_reference, p.product_code, p.name AS product_name, u.full_name AS recorded_by_name
           FROM receptions r
           JOIN purchase_orders po ON po.id = r.po_id
           JOIN products p ON p.id = r.product_id
           JOIN users u ON u.id = r.recorded_by_user_id
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY r.reception_date DESC, r.id DESC`
        )
        .all(...params) as Array<Record<string, unknown>>;

      const mapped = rows.map((r) => ({
        sheetNumber: String(r.reception_sheet_number),
        poReference: String(r.po_reference),
        product: `${String(r.product_code)} — ${String(r.product_name)}`,
        receptionDate: String(r.reception_date),
        qtyReceived: Number(r.qty_received),
        qtyExpected: Number(r.qty_expected_from_order),
        qtyRemaining: Number(r.qty_remaining),
        receivedBy: String(r.received_by),
        recordedBy: String(r.recorded_by_name),
        remarks: String(r.remarks ?? ''),
      }));

      return {
        title: 'C. Reception Report',
        subtitle: `PO: ${poReference || 'All'} | Sheet: ${sheetNumber || 'All'}`,
        periodLabel,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: true,
        columns: [
          { key: 'sheetNumber', header: 'Reception Sheet', width: 16 },
          { key: 'poReference', header: 'PO Ref', width: 16 },
          { key: 'product', header: 'Product', width: 28 },
          { key: 'receptionDate', header: 'Date', width: 12 },
          { key: 'qtyReceived', header: 'Received', width: 11, align: 'right', numFmt: '#,##0.##' },
          { key: 'qtyExpected', header: 'Expected', width: 11, align: 'right', numFmt: '#,##0.##' },
          { key: 'qtyRemaining', header: 'Remaining', width: 11, align: 'right', numFmt: '#,##0.##' },
          { key: 'receivedBy', header: 'Received By', width: 18 },
          { key: 'recordedBy', header: 'Recorded By', width: 18 },
          { key: 'remarks', header: 'Remarks', width: 24 },
        ],
        rows: mapped,
        summaryPairs: [
          { label: 'Receptions Count', value: mapped.length },
          {
            label: 'Total Units Received',
            value: mapped.reduce((s, r) => s + r.qtyReceived, 0),
          },
        ],
      };
    }

    if (reportType === 'purchase-orders') {
      const orders = loadPurchaseOrders({
        search: poReference,
        status: status || 'all',
      }).filter((po) => {
        if (dateFrom && po.orderDate < dateFrom) return false;
        if (dateTo && po.orderDate > dateTo) return false;
        return true;
      });

      const mapped = orders.map((po) => ({
        poReference: po.poReference,
        supplier: po.supplierName || '-',
        orderDate: po.orderDate,
        expectedDate: po.expectedDeliveryDate,
        qtyOrdered: po.totalOrdered,
        qtyReceived: po.totalReceived,
        qtyRemaining: po.totalRemaining,
        status: po.isOverdue ? `${po.status} (Overdue)` : po.status,
      }));

      return {
        title: 'D. Purchase Order Report',
        subtitle: `Status Filter: ${status || 'All'}`,
        periodLabel,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: true,
        columns: [
          { key: 'poReference', header: 'PO Reference', width: 18 },
          { key: 'supplier', header: 'Supplier', width: 24 },
          { key: 'orderDate', header: 'Order Date', width: 14 },
          { key: 'expectedDate', header: 'Expected Date', width: 14 },
          { key: 'qtyOrdered', header: 'Ordered', width: 12, align: 'right', numFmt: '#,##0.##' },
          { key: 'qtyReceived', header: 'Received', width: 12, align: 'right', numFmt: '#,##0.##' },
          { key: 'qtyRemaining', header: 'Remaining', width: 12, align: 'right', numFmt: '#,##0.##' },
          { key: 'status', header: 'Status', width: 20 },
        ],
        rows: mapped,
        summaryPairs: [{ label: 'Total Orders', value: mapped.length }],
      };
    }

    if (reportType === 'low-critical') {
      const rows = db
        .prepare(
          `SELECT * FROM products WHERE is_active = 1 ORDER BY current_stock ASC, product_code ASC`
        )
        .all() as Array<Record<string, unknown>>;

      const mapped = rows
        .map((r) => {
          const cur = Number(r.current_stock);
          const min = Number(r.min_threshold);
          const crit = Number(r.critical_threshold);
          const st = computeStockStatus(cur, min, crit);
          return {
            productCode: String(r.product_code),
            name: String(r.name),
            currentStock: cur,
            minThreshold: min,
            criticalThreshold: crit,
            stockStatus: st,
          };
        })
        .filter((r) => r.stockStatus !== 'NORMAL');

      return {
        title: 'E. Low and Critical Stock Report',
        subtitle: 'Active products at or below minimum/critical thresholds or out of stock',
        periodLabel: new Date().toISOString().slice(0, 10),
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: false,
        columns: [
          { key: 'productCode', header: 'Product Code', width: 18 },
          { key: 'name', header: 'Product Name', width: 32 },
          { key: 'currentStock', header: 'Current Qty', width: 13, align: 'right', numFmt: '#,##0.##' },
          { key: 'minThreshold', header: 'Min Threshold', width: 14, align: 'right', numFmt: '#,##0.##' },
          { key: 'criticalThreshold', header: 'Critical Threshold', width: 16, align: 'right', numFmt: '#,##0.##' },
          { key: 'stockStatus', header: 'Stock Status', width: 16 },
        ],
        rows: mapped,
        summaryPairs: [{ label: 'Flagged Products', value: mapped.length }],
      };
    }

    if (reportType === 'most-requested') {
      const cutoff = dateFrom || new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
      const end = dateTo || new Date().toISOString().slice(0, 10);

      const rows = db
        .prepare(
          `SELECT p.product_code, p.name AS product_name,
                  SUM(ABS(m.quantity_delta)) AS total_issued,
                  COUNT(*) AS exit_transactions
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           WHERE m.movement_type = 'EXIT'
             AND substr(m.created_at, 1, 10) >= ?
             AND substr(m.created_at, 1, 10) <= ?
             AND m.id NOT IN (
               SELECT reversed_movement_id FROM stock_movements WHERE reversed_movement_id IS NOT NULL
             )
           GROUP BY p.id
           ORDER BY total_issued DESC
           LIMIT 10`
        )
        .all(cutoff, end) as Array<Record<string, unknown>>;

      const mapped = rows.map((r) => ({
        productCode: String(r.product_code),
        productName: String(r.product_name),
        totalIssued: Number(r.total_issued),
        exitTransactions: Number(r.exit_transactions),
        period: `${cutoff} to ${end}`,
      }));

      return {
        title: 'F. Most Requested Products Report',
        subtitle: `Top 10 products by stock EXIT quantity`,
        periodLabel: `${cutoff} to ${end}`,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: false,
        columns: [
          { key: 'productCode', header: 'Product Code', width: 18 },
          { key: 'productName', header: 'Product Name', width: 34 },
          { key: 'totalIssued', header: 'Qty Issued', width: 14, align: 'right', numFmt: '#,##0.##' },
          { key: 'exitTransactions', header: 'Exit Transactions', width: 18, align: 'right', numFmt: '#,##0' },
          { key: 'period', header: 'Reporting Period', width: 24 },
        ],
        rows: mapped,
        summaryPairs: [{ label: 'Top Products Listed', value: mapped.length }],
      };
    }

    if (reportType === 'audit') {
      const where: string[] = [];
      const params: Array<string | number> = [];
      if (dateFrom) {
        where.push(`substr(created_at, 1, 10) >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push(`substr(created_at, 1, 10) <= ?`);
        params.push(dateTo);
      }
      if (userId > 0) {
        where.push(`user_id = ?`);
        params.push(userId);
      }

      const rows = db
        .prepare(
          `SELECT * FROM audit_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 500`
        )
        .all(...params) as Array<Record<string, unknown>>;

      const mapped = rows.map((r) => ({
        username: String(r.username),
        action: String(r.action),
        createdAt: String(r.created_at).slice(0, 19).replace('T', ' '),
        affectedRecord: `${String(r.entity_type)}${r.entity_id ? ' #' + String(r.entity_id) : ''}`,
        details: String(r.details ?? ''),
      }));

      return {
        title: 'G. User Activity and Audit Report',
        subtitle: 'Security & operational audit trail',
        periodLabel,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: true,
        columns: [
          { key: 'username', header: 'User', width: 16 },
          { key: 'action', header: 'Action Performed', width: 22 },
          { key: 'createdAt', header: 'Date & Time', width: 20 },
          { key: 'affectedRecord', header: 'Affected Record', width: 20 },
          { key: 'details', header: 'Operation Details', width: 44 },
        ],
        rows: mapped,
        summaryPairs: [{ label: 'Audit Entries', value: mapped.length }],
      };
    }

    if (reportType === 'adjustments') {
      const where: string[] = [`m.movement_type = 'ADJUSTMENT'`];
      const params: Array<string | number> = [];
      if (dateFrom) {
        where.push(`substr(m.created_at, 1, 10) >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        where.push(`substr(m.created_at, 1, 10) <= ?`);
        params.push(dateTo);
      }
      if (productId > 0) {
        where.push(`m.product_id = ?`);
        params.push(productId);
      }
      if (userId > 0) {
        where.push(`m.recorded_by_user_id = ?`);
        params.push(userId);
      }

      const rows = db
        .prepare(
          `SELECT m.*, p.product_code, p.name AS product_name, u.full_name AS user_name
           FROM stock_movements m
           JOIN products p ON p.id = m.product_id
           JOIN users u ON u.id = m.recorded_by_user_id
           WHERE ${where.join(' AND ')}
           ORDER BY m.created_at DESC`
        )
        .all(...params) as Array<Record<string, unknown>>;

      const mapped = rows.map((r) => ({
        product: `${String(r.product_code)} — ${String(r.product_name)}`,
        previousQty: Number(r.previous_stock),
        adjustmentQty: Number(r.quantity_delta),
        resultingQty: Number(r.resulting_stock),
        reason: String(r.reason ?? ''),
        responsibleUser: String(r.user_name),
        date: String(r.created_at).slice(0, 19).replace('T', ' '),
      }));

      return {
        title: 'H. Stock Adjustment Report',
        subtitle: 'Authorized stock adjustments & controlled reversals',
        periodLabel,
        generatedBy: actorName,
        generatedAt,
        companyName: settings.companyName,
        landscape: true,
        columns: [
          { key: 'product', header: 'Product', width: 30 },
          { key: 'previousQty', header: 'Previous Qty', width: 13, align: 'right', numFmt: '#,##0.##' },
          { key: 'adjustmentQty', header: 'Adjustment', width: 13, align: 'right', numFmt: '+#,##0.##;-#,##0.##;0' },
          { key: 'resultingQty', header: 'Resulting Qty', width: 13, align: 'right', numFmt: '#,##0.##' },
          { key: 'reason', header: 'Reason', width: 32 },
          { key: 'responsibleUser', header: 'Responsible User', width: 18 },
          { key: 'date', header: 'Date', width: 20 },
        ],
        rows: mapped,
        summaryPairs: [{ label: 'Adjustment Records', value: mapped.length }],
      };
    }

    throw new Error('Unknown report type.');
  }

  router.get(
    '/reports/:reportType',
    requireAuth,
    requirePermission('reports.view'),
    (req: AuthenticatedRequest, res) => {
      try {
        const dataset = buildReportDataset(
          req.params.reportType,
          req.query as Record<string, unknown>,
          req.authUser!.fullName
        );
        res.json({ report: dataset });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to generate report.',
        });
      }
    }
  );

  router.get(
    '/reports/:reportType/export/:format',
    requireAuth,
    requirePermission('reports.export'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const dataset = buildReportDataset(
          req.params.reportType,
          req.query as Record<string, unknown>,
          req.authUser!.fullName
        );
        if (dataset.rows.length === 0) {
          res.status(400).json({
            error: 'No records match the current filters. Adjust filters before exporting.',
          });
          return;
        }
        const format = req.params.format.toLowerCase();
        const safeName = req.params.reportType.replace(/[^a-z0-9-_]/gi, '');

        if (format === 'xlsx') {
          const buf = await generateReportExcel(dataset);
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          );
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="PHIFA_${safeName}_${new Date().toISOString().slice(0, 10)}.xlsx"`
          );
          res.send(buf);
          return;
        }
        if (format === 'pdf') {
          const buf = await generateReportPdf(dataset);
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="PHIFA_${safeName}_${new Date().toISOString().slice(0, 10)}.pdf"`
          );
          res.send(buf);
          return;
        }
        res.status(400).json({ error: 'Unsupported format. Choose xlsx or pdf.' });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Export failed.',
        });
      }
    }
  );

  // ================= BACKUPS & RESTORE =================
  router.get(
    '/backups',
    requireAuth,
    requirePermission('backups.manage'),
    (_req, res) => {
      const files = fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => f.endsWith('.db'))
        .sort()
        .reverse();

      const db = getDb();
      const logs = db
        .prepare(`SELECT * FROM backup_logs ORDER BY created_at DESC LIMIT 100`)
        .all() as Array<Record<string, unknown>>;

      const logByFile = new Map(logs.map((l) => [String(l.filename), l]));

      const backups = files.map((filename) => {
        const stat = fs.statSync(path.join(BACKUP_DIR, filename));
        const meta = logByFile.get(filename);
        return {
          filename,
          sizeBytes: stat.size,
          createdAt: meta ? String(meta.created_at) : stat.mtime.toISOString(),
          triggerType: meta ? String(meta.trigger_type) : 'MANUAL',
          createdBy: meta ? String(meta.created_by) : 'System',
        };
      });

      res.json({ backups, dbPath: DB_PATH, backupDir: BACKUP_DIR });
    }
  );

  router.post(
    '/backups/create',
    requireAuth,
    requirePermission('backups.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const settings = getSettings();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `phifa_backup_${stamp}.db`;
        const destPath = path.resolve(BACKUP_DIR, filename);

        if (!destPath.startsWith(BACKUP_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid backup destination path.' });
          return;
        }

        await createOnlineBackup(destPath);
        const stat = fs.statSync(destPath);
        const db = getDb();
        const now = new Date().toISOString();

        db.prepare(
          `INSERT INTO backup_logs (filename, size_bytes, trigger_type, created_by, created_at)
           VALUES (?, ?, 'MANUAL', ?, ?)`
        ).run(filename, stat.size, actor.username, now);

        // Enforce retention without ever deleting the only available backup
        const allFiles = fs
          .readdirSync(BACKUP_DIR)
          .filter((f) => f.endsWith('.db'))
          .sort();
        const retention = Math.max(1, settings.backupRetentionCount);
        while (allFiles.length > retention && allFiles.length > 1) {
          const oldest = allFiles.shift()!;
          const oldPath = path.resolve(BACKUP_DIR, oldest);
          if (oldPath.startsWith(BACKUP_DIR + path.sep)) {
            fs.unlinkSync(oldPath);
          }
        }

        logAudit({
          userId: actor.id,
          username: actor.username,
          action: 'BACKUP_CREATED',
          entityType: 'BACKUP',
          entityId: filename,
          details: `Created manual database backup (${stat.size} bytes)`,
          ipAddress: getClientIp(req),
        });

        res.status(201).json({ filename, sizeBytes: stat.size });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Backup creation failed.',
        });
      }
    }
  );

  router.get(
    '/backups/:filename/download',
    requireAuth,
    requirePermission('backups.manage'),
    (req, res) => {
      const safeFilename = path.basename(req.params.filename);
      const fullPath = path.resolve(BACKUP_DIR, safeFilename);
      if (!fullPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Backup file not found.' });
        return;
      }
      res.download(fullPath, safeFilename);
    }
  );

  router.post(
    '/backups/:filename/restore',
    requireAuth,
    requirePermission('backups.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const actor = req.authUser!;
        const safeFilename = path.basename(req.params.filename);
        const backupPath = path.resolve(BACKUP_DIR, safeFilename);

        if (!backupPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(backupPath)) {
          res.status(404).json({ error: 'Backup file not found.' });
          return;
        }

        // Verify SQLite magic header
        const fd = fs.openSync(backupPath, 'r');
        const headerBuf = Buffer.alloc(16);
        fs.readSync(fd, headerBuf, 0, 16, 0);
        fs.closeSync(fd);
        if (!headerBuf.toString('utf8').startsWith('SQLite format 3')) {
          res.status(400).json({ error: 'Selected file is not a valid SQLite database.' });
          return;
        }

        // Take a mandatory pre-restore safety snapshot before overwriting active DB
        const safetyName = `phifa_prerestore_${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
        const safetyPath = path.resolve(BACKUP_DIR, safetyName);
        await createOnlineBackup(safetyPath);

        const db = getDb();
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        db.close();

        fs.copyFileSync(backupPath, DB_PATH);
        for (const ext of ['-wal', '-shm']) {
          if (fs.existsSync(DB_PATH + ext)) {
            fs.unlinkSync(DB_PATH + ext);
          }
        }

        const reopened = reloadDb();
        reopened.exec(`
          PRAGMA journal_mode = WAL;
          PRAGMA synchronous = NORMAL;
          PRAGMA foreign_keys = ON;
          PRAGMA busy_timeout = 5000;
        `);

        logAudit(
          {
            userId: actor.id,
            username: actor.username,
            action: 'BACKUP_RESTORED',
            entityType: 'BACKUP',
            entityId: safeFilename,
            details: `Restored database from ${safeFilename} (safety snapshot saved as ${safetyName})`,
            ipAddress: getClientIp(req),
          },
          reopened
        );

        res.json({ ok: true, safetySnapshot: safetyName });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Restore procedure failed.',
        });
      }
    }
  );

  // ================= AUDIT LOG =================
  router.get(
    '/audit-logs',
    requireAuth,
    requirePermission('audit.view'),
    (req, res) => {
      const search = String(req.query.search ?? '').trim();
      const db = getDb();
      const where = search
        ? `WHERE username LIKE ? OR action LIKE ? OR entity_type LIKE ? OR details LIKE ?`
        : '';
      const params = search
        ? [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`]
        : [];
      const rows = db
        .prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC, id DESC LIMIT 300`)
        .all(...params) as Array<Record<string, unknown>>;

      res.json({
        logs: rows.map((r) => ({
          id: Number(r.id),
          userId: r.user_id ? Number(r.user_id) : null,
          username: String(r.username),
          action: String(r.action),
          entityType: String(r.entity_type),
          entityId: String(r.entity_id ?? ''),
          details: String(r.details ?? ''),
          ipAddress: String(r.ip_address ?? ''),
          createdAt: String(r.created_at),
        })),
      });
    }
  );

  return router;
}
