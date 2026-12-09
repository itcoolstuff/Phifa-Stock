import type { DatabaseSync } from 'node:sqlite';
import { NotificationSeverity, NotificationType } from '../shared/types.ts';
import { getDb } from './db.ts';

interface DesiredAlert {
  alertKey: string;
  alertType: NotificationType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  entityType: 'PRODUCT' | 'PURCHASE_ORDER';
  entityId: number;
  entityReference: string;
}

/**
 * Evaluates current inventory levels and purchase order states,
 * creating deduplicated active alerts and automatically resolving
 * alerts whose underlying conditions have been cleared.
 */
export function syncNotifications(dbOverride?: DatabaseSync): void {
  const db = dbOverride ?? getDb();
  const desiredAlerts = new Map<string, DesiredAlert>();
  const today = new Date().toISOString().slice(0, 10);

  // 1. Evaluate active products
  const products = db
    .prepare(
      `SELECT id, product_code, name, unit, current_stock, min_threshold, critical_threshold
       FROM products
       WHERE is_active = 1`
    )
    .all() as Array<{
    id: number;
    product_code: string;
    name: string;
    unit: string;
    current_stock: number;
    min_threshold: number;
    critical_threshold: number;
  }>;

  for (const p of products) {
    if (p.current_stock <= 0) {
      const key = `PRODUCT_OUT_${p.id}`;
      desiredAlerts.set(key, {
        alertKey: key,
        alertType: 'OUT_OF_STOCK',
        severity: 'CRITICAL',
        title: `Out of Stock: ${p.product_code}`,
        message: `${p.name} (${p.product_code}) has 0 ${p.unit} remaining.`,
        entityType: 'PRODUCT',
        entityId: p.id,
        entityReference: p.product_code,
      });
    } else if (p.current_stock <= p.critical_threshold && p.critical_threshold > 0) {
      const key = `PRODUCT_CRIT_${p.id}`;
      desiredAlerts.set(key, {
        alertKey: key,
        alertType: 'CRITICAL_STOCK',
        severity: 'CRITICAL',
        title: `Critical Stock: ${p.product_code}`,
        message: `${p.name} is at ${p.current_stock} ${p.unit} (critical threshold: ${p.critical_threshold} ${p.unit}).`,
        entityType: 'PRODUCT',
        entityId: p.id,
        entityReference: p.product_code,
      });
    } else if (p.current_stock <= p.min_threshold && p.min_threshold > 0) {
      const key = `PRODUCT_LOW_${p.id}`;
      desiredAlerts.set(key, {
        alertKey: key,
        alertType: 'LOW_STOCK',
        severity: 'WARNING',
        title: `Low Stock: ${p.product_code}`,
        message: `${p.name} is at ${p.current_stock} ${p.unit} (minimum threshold: ${p.min_threshold} ${p.unit}).`,
        entityType: 'PRODUCT',
        entityId: p.id,
        entityReference: p.product_code,
      });
    }
  }

  // 2. Evaluate open purchase orders
  const openPos = db
    .prepare(
      `SELECT po.id, po.po_reference, po.expected_delivery_date, po.status,
              COALESCE(SUM(l.qty_ordered), 0) AS total_ordered,
              COALESCE(SUM(l.qty_received), 0) AS total_received
       FROM purchase_orders po
       LEFT JOIN purchase_order_lines l ON l.po_id = po.id
       WHERE po.status IN ('Pending', 'Partially Received')
       GROUP BY po.id`
    )
    .all() as Array<{
    id: number;
    po_reference: string;
    expected_delivery_date: string;
    status: string;
    total_ordered: number;
    total_received: number;
  }>;

  for (const po of openPos) {
    const remaining = Math.max(0, po.total_ordered - po.total_received);
    if (po.expected_delivery_date && po.expected_delivery_date < today) {
      const key = `PO_OVERDUE_${po.id}`;
      desiredAlerts.set(key, {
        alertKey: key,
        alertType: 'OVERDUE_PO',
        severity: 'CRITICAL',
        title: `Overdue Purchase Order: ${po.po_reference}`,
        message: `Expected delivery was ${po.expected_delivery_date}. Remaining quantity: ${remaining}.`,
        entityType: 'PURCHASE_ORDER',
        entityId: po.id,
        entityReference: po.po_reference,
      });
    }

    if (po.status === 'Partially Received') {
      const key = `PO_INCOMPLETE_${po.id}`;
      desiredAlerts.set(key, {
        alertKey: key,
        alertType: 'INCOMPLETE_DELIVERY',
        severity: 'WARNING',
        title: `Incomplete Delivery: ${po.po_reference}`,
        message: `Partially received (${po.total_received} of ${po.total_ordered}). Remaining: ${remaining}.`,
        entityType: 'PURCHASE_ORDER',
        entityId: po.id,
        entityReference: po.po_reference,
      });
    }
  }

  const now = new Date().toISOString();

  // Upsert desired alerts
  const upsert = db.prepare(`
    INSERT INTO notifications (
      alert_key, alert_type, severity, title, message, entity_type, entity_id, entity_reference, is_resolved, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
    ON CONFLICT(alert_key) DO UPDATE SET
      alert_type = excluded.alert_type,
      severity = excluded.severity,
      title = excluded.title,
      message = excluded.message,
      entity_reference = excluded.entity_reference,
      is_resolved = 0,
      resolved_at = NULL
  `);

  for (const alert of desiredAlerts.values()) {
    upsert.run(
      alert.alertKey,
      alert.alertType,
      alert.severity,
      alert.title,
      alert.message,
      alert.entityType,
      alert.entityId,
      alert.entityReference,
      now
    );
  }

  // Resolve any active alerts no longer in desiredAlerts
  const activeRows = db
    .prepare(`SELECT id, alert_key FROM notifications WHERE is_resolved = 0`)
    .all() as Array<{ id: number; alert_key: string }>;

  const resolveStmt = db.prepare(
    `UPDATE notifications SET is_resolved = 1, resolved_at = ? WHERE id = ?`
  );

  for (const row of activeRows) {
    if (!desiredAlerts.has(row.alert_key)) {
      resolveStmt.run(now, row.id);
    }
  }
}
