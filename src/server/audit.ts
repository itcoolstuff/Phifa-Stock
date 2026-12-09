import type { DatabaseSync } from 'node:sqlite';
import { getDb } from './db.ts';

export interface AuditInput {
  userId?: number | null;
  username: string;
  action: string;
  entityType: string;
  entityId?: string | number;
  details?: string;
  ipAddress?: string;
}

export function logAudit(input: AuditInput, dbOverride?: DatabaseSync): void {
  const db = dbOverride ?? getDb();
  const stmt = db.prepare(`
    INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    input.userId ?? null,
    input.username,
    input.action,
    input.entityType,
    input.entityId !== undefined ? String(input.entityId) : '',
    input.details ?? '',
    input.ipAddress ?? '',
    new Date().toISOString()
  );
}
