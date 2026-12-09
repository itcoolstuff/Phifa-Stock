export type RoleKey =
  | 'SUPER_USER_IT'
  | 'STOCK_MANAGER'
  | 'STOCK_ASSISTANT'
  | 'VIEWER_AUDITOR';

export const ALL_PERMISSIONS = [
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
  'users.manage',
  'roles.manage',
  'settings.manage',
  'backups.manage',
  'audit.view',
] as const;

export type PermissionKey = (typeof ALL_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<PermissionKey, { label: string; group: string }> = {
  'dashboard.view': { label: 'View Dashboard', group: 'General' },
  'products.view': { label: 'View Products & Stock', group: 'Products' },
  'products.manage': { label: 'Create & Edit Products', group: 'Products' },
  'products.deactivate': { label: 'Deactivate / Reactivate Products', group: 'Products' },
  'movements.view': { label: 'View Stock Movements', group: 'Stock Movements' },
  'movements.entry': { label: 'Record Stock Entries', group: 'Stock Movements' },
  'movements.exit': { label: 'Record Stock Exits & Issue Slips', group: 'Stock Movements' },
  'movements.adjust': { label: 'Perform Stock Adjustments', group: 'Stock Movements' },
  'movements.reverse': { label: 'Reverse Stock Movements', group: 'Stock Movements' },
  'po.view': { label: 'View Purchase Orders', group: 'Purchase Orders' },
  'po.manage': { label: 'Create & Edit Purchase Orders', group: 'Purchase Orders' },
  'po.cancel': { label: 'Cancel Purchase Orders', group: 'Purchase Orders' },
  'receptions.view': { label: 'View Receptions', group: 'Receptions' },
  'receptions.create': { label: 'Register & Validate Receptions', group: 'Receptions' },
  'receptions.over_receive': { label: 'Authorize Over-Receiving Beyond PO Qty', group: 'Receptions' },
  'reports.view': { label: 'View Reports & Analytics', group: 'Reports' },
  'reports.export': { label: 'Export Excel (.xlsx) & PDF (.pdf)', group: 'Reports' },
  'notifications.view': { label: 'View Notifications', group: 'Notifications' },
  'users.manage': { label: 'Manage Users & Accounts', group: 'Administration' },
  'roles.manage': { label: 'Configure Role Permissions', group: 'Administration' },
  'settings.manage': { label: 'Configure Application Settings', group: 'Administration' },
  'backups.manage': { label: 'Manage Database Backups & Restore', group: 'Administration' },
  'audit.view': { label: 'Review Security & Audit Log', group: 'Administration' },
};

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  email: string;
  roleKey: RoleKey;
  roleName: string;
  isActive: boolean;
  isProtected: boolean;
  permissions: PermissionKey[];
  createdAt: string;
  lastLoginAt: string | null;
}

export interface RoleDefinition {
  roleKey: RoleKey;
  roleName: string;
  description: string;
  isSystemLocked: boolean;
  permissions: PermissionKey[];
}

export interface AppSettings {
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  companyEmail: string;
  branchName: string;
  currencyCode: string;
  enableFinancialFields: boolean;
  enableSuppliers: boolean;
  allowOverReceiveWithAuth: boolean;
  returnPolicyText: string;
  backupRetentionCount: number;
  autoBackupEnabled: boolean;
  autoBackupIntervalHours: number;
}

export type StockHealthStatus = 'NORMAL' | 'LOW' | 'CRITICAL' | 'OUT_OF_STOCK';

export interface Product {
  id: number;
  productCode: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  minThreshold: number;
  criticalThreshold: number;
  storageLocation: string;
  unitPrice: number;
  description: string;
  isActive: boolean;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
  stockStatus: StockHealthStatus;
  hasTransactions?: boolean;
}

export type MovementType = 'ENTRY' | 'EXIT' | 'ADJUSTMENT';

export interface StockMovement {
  id: number;
  reference: string;
  productId: number;
  productCode: string;
  productName: string;
  unit: string;
  movementType: MovementType;
  quantityDelta: number;
  previousStock: number;
  resultingStock: number;
  createdAt: string;
  recordedByUserId: number;
  recordedByName: string;
  reason: string;
  relatedPoId: number | null;
  relatedPoReference: string | null;
  relatedReceptionId: number | null;
  relatedReceptionSheet: string | null;
  issueSlipId: number | null;
  issueSlipNumber: string | null;
  reversedMovementId: number | null;
  isReversed: boolean;
  isSample: boolean;
}

export interface IssueSlipItem {
  id: number;
  issueSlipId: number;
  productId: number;
  productCode: string;
  location: string;
  description: string;
  category: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface IssueSlip {
  id: number;
  slipNumber: string;
  issueDate: string;
  branchName: string;
  documentType: string;
  transactionStatus: string;
  clientNumber: string;
  clientName: string;
  clientAddress: string;
  clientPhone: string;
  sellerName: string;
  depotType: string;
  remarks: string;
  totalArticles: number;
  totalAmount: number;
  balanceDue: number;
  currencyCode: string;
  showFinancials: boolean;
  recordedByUserId: number;
  recordedByName: string;
  isSample: boolean;
  createdAt: string;
  items: IssueSlipItem[];
}

export type PurchaseOrderStatus =
  | 'Pending'
  | 'Partially Received'
  | 'Completed'
  | 'Cancelled';

export interface PurchaseOrderLine {
  id: number;
  poId: number;
  productId: number;
  productCode: string;
  productName: string;
  unit: string;
  qtyOrdered: number;
  qtyReceived: number;
  qtyRemaining: number;
}

export interface PurchaseOrder {
  id: number;
  poReference: string;
  supplierName: string;
  supplierContact: string;
  orderDate: string;
  expectedDeliveryDate: string;
  status: PurchaseOrderStatus;
  isOverdue: boolean;
  remarks: string;
  createdByUserId: number;
  createdByName: string;
  createdAt: string;
  totalOrdered: number;
  totalReceived: number;
  totalRemaining: number;
  isSample: boolean;
  lines: PurchaseOrderLine[];
}

export interface ReceptionRecord {
  id: number;
  receptionSheetNumber: string;
  poId: number;
  poReference: string;
  poLineId: number;
  productId: number;
  productCode: string;
  productName: string;
  unit: string;
  receptionDate: string;
  qtyReceived: number;
  qtyExpectedFromOrder: number;
  qtyReceivedToDate: number;
  qtyRemaining: number;
  receivedBy: string;
  recordedByUserId: number;
  recordedByName: string;
  remarks: string;
  overReceiveAuthorized: boolean;
  isSample: boolean;
  createdAt: string;
}

export type NotificationType =
  | 'LOW_STOCK'
  | 'CRITICAL_STOCK'
  | 'OUT_OF_STOCK'
  | 'OVERDUE_PO'
  | 'INCOMPLETE_DELIVERY';

export type NotificationSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface StockNotification {
  id: number;
  alertKey: string;
  alertType: NotificationType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  entityType: 'PRODUCT' | 'PURCHASE_ORDER';
  entityId: number;
  entityReference: string;
  isResolved: boolean;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuditLogEntry {
  id: number;
  userId: number | null;
  username: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  ipAddress: string;
  createdAt: string;
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  triggerType: 'MANUAL' | 'AUTOMATIC' | 'PRE_RESTORE';
  createdBy: string;
}
