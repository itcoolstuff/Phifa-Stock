import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  ALL_PERMISSIONS,
  AuthUser,
  PermissionKey,
  RoleKey,
} from '../shared/types.ts';
import { getDb, runInTransaction } from './db.ts';
import { logAudit } from './audit.ts';

const SESSION_TTL_HOURS = 12;

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  sessionTokenHash?: string;
}

export function hashPassword(password: string, existingSalt?: string): {
  hash: string;
  salt: string;
} {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(
  password: string,
  storedHash: string,
  salt: string
): boolean {
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derivedBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derivedBuf, storedBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress ?? '';
}

export function ensureEnvSuperUserIfConfigured(): void {
  const envPass = process.env.SUPER_USER_IT_PASSWORD?.trim();
  if (!envPass) {
    return;
  }
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT id FROM users WHERE role_key = 'SUPER_USER_IT' AND is_protected = 1 LIMIT 1`
    )
    .get() as { id: number } | undefined;

  const { hash, salt } = hashPassword(envPass);
  const now = new Date().toISOString();

  if (!existing) {
    db.prepare(
      `INSERT INTO users (username, full_name, email, password_hash, password_salt, role_key, is_active, is_protected, created_at)
       VALUES (?, ?, ?, ?, ?, 'SUPER_USER_IT', 1, 1, ?)`
    ).run('super_it', 'SUPER USER IT', '', hash, salt, now);
  } else {
    // Environment secret overrides fallback claimed hash when configured
    db.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, is_active = 1 WHERE id = ?`
    ).run(hash, salt, existing.id);
  }
}

export function requiresInitialSetup(): boolean {
  if (process.env.SUPER_USER_IT_PASSWORD?.trim()) {
    return false;
  }
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id FROM users WHERE role_key = 'SUPER_USER_IT' AND is_protected = 1 LIMIT 1`
    )
    .get();
  return !row;
}

export function bootstrapSuperUser(
  username: string,
  fullName: string,
  email: string,
  password: string,
  ipAddress: string,
  userAgent: string
): { user: AuthUser; token: string } {
  if (process.env.SUPER_USER_IT_PASSWORD?.trim()) {
    throw new Error('Bootstrap is disabled because SUPER_USER_IT_PASSWORD is configured.');
  }

  return runInTransaction((db) => {
    const existing = db
      .prepare(
        `SELECT id FROM users WHERE role_key = 'SUPER_USER_IT' AND is_protected = 1 LIMIT 1`
      )
      .get();

    if (existing) {
      throw new Error('Super User IT account has already been initialized.');
    }

    const cleanUsername = username.trim();
    if (cleanUsername.length < 3) {
      throw new Error('Username must be at least 3 characters.');
    }
    if (password.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();

    const insertRes = db
      .prepare(
        `INSERT INTO users (username, full_name, email, password_hash, password_salt, role_key, is_active, is_protected, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, 'SUPER_USER_IT', 1, 1, ?, ?)`
      )
      .run(cleanUsername, fullName.trim() || 'SUPER USER IT', email.trim(), hash, salt, now, now);

    const userId = Number(insertRes.lastInsertRowid);
    const token = createSessionForUser(userId, ipAddress, userAgent, db);
    const user = getAuthUserById(userId, db);
    if (!user) {
      throw new Error('Failed to load created Super User IT profile.');
    }

    logAudit(
      {
        userId,
        username: user.username,
        action: 'BOOTSTRAP_SUPER_USER_IT',
        entityType: 'USER',
        entityId: userId,
        details: 'Initialized protected SUPER USER IT account',
        ipAddress,
      },
      db
    );

    return { user, token };
  });
}

export function createSessionForUser(
  userId: number,
  ipAddress: string,
  userAgent: string,
  dbOverride = getDb()
): string {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);

  dbOverride
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, ip_address, user_agent, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      tokenHash,
      userId,
      ipAddress,
      userAgent.slice(0, 200),
      now.toISOString(),
      expires.toISOString(),
      now.toISOString()
    );

  return token;
}

export function getAuthUserById(
  userId: number,
  dbOverride = getDb()
): AuthUser | null {
  const row = dbOverride
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.role_key, u.is_active, u.is_protected,
              u.custom_permissions_json, u.created_at, u.last_login_at,
              r.role_name, r.permissions_json
       FROM users u
       JOIN roles r ON u.role_key = r.role_key
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        id: number;
        username: string;
        full_name: string;
        email: string;
        role_key: RoleKey;
        is_active: number;
        is_protected: number;
        custom_permissions_json: string | null;
        created_at: string;
        last_login_at: string | null;
        role_name: string;
        permissions_json: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  let permissions: PermissionKey[];
  if (row.role_key === 'SUPER_USER_IT') {
    permissions = [...ALL_PERMISSIONS];
  } else if (row.custom_permissions_json) {
    permissions = JSON.parse(row.custom_permissions_json) as PermissionKey[];
  } else {
    permissions = JSON.parse(row.permissions_json) as PermissionKey[];
  }

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    roleKey: row.role_key,
    roleName: row.role_name,
    isActive: row.is_active === 1,
    isProtected: row.is_protected === 1,
    permissions,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function validateSessionToken(token: string): {
  user: AuthUser;
  tokenHash: string;
} | null {
  if (!token) {
    return null;
  }
  const db = getDb();
  const tokenHash = hashToken(token);
  const nowIso = new Date().toISOString();

  const session = db
    .prepare(
      `SELECT token_hash, user_id, expires_at FROM sessions WHERE token_hash = ?`
    )
    .get(tokenHash) as
    | { token_hash: string; user_id: number; expires_at: string }
    | undefined;

  if (!session) {
    return null;
  }

  if (session.expires_at <= nowIso) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }

  const user = getAuthUserById(session.user_id, db);
  if (!user || !user.isActive) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }

  // Sliding session refresh
  const nextExpires = new Date(
    Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000
  ).toISOString();
  db.prepare(
    `UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?`
  ).run(nowIso, nextExpires, tokenHash);

  return { user, tokenHash };
}

export function revokeSession(tokenHash: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  const token =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

  const validated = validateSessionToken(token);
  if (!validated) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  req.authUser = validated.user;
  req.sessionTokenHash = validated.tokenHash;
  next();
}

export function hasPermission(user: AuthUser, permission: PermissionKey): boolean {
  if (user.roleKey === 'SUPER_USER_IT') {
    return true;
  }
  return user.permissions.includes(permission);
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!hasPermission(req.authUser, permission)) {
      res.status(403).json({
        error: `Access denied. Required permission: ${permission}`,
      });
      return;
    }
    next();
  };
}
