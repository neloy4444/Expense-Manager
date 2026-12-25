export const MASTER_ADMIN_EMAIL = 'neloypal94@gmail.com';

// Optional starter suggestions users can choose to add to their private categories.
// Never forced on entry or validation — every user can create any custom category label.
export const DEFAULT_CATEGORY_SUGGESTIONS = [
  'Transport',
  'Food & Dining',
  'Utilities',
  'Rent & Housing',
  'Office Supplies',
  'Healthcare',
  'Education',
  'Maintenance',
  'Other',
] as const;

export type ExpenseCategory = string;

export interface UserCategory {
  id: string;
  ownerId: string;
  name: string;
  createdAt: unknown;
  updatedAt: unknown;
}

// Default spreadsheet columns seeded ONCE for a new user who has no columns yet.
// Users can freely rename, delete, reorder, or add unlimited custom columns (up to 40).
export const DEFAULT_SHEET_COLUMNS = [
  'Food Cost',
  'Vehicle Fare',
  'Hotel Rent',
  'Other Expenses',
] as const;

// Optional quick-add suggestions for the customizable tabular expense sheet.
export const SHEET_COLUMN_SUGGESTIONS = [
  'Food Cost',
  'Vehicle Fare',
  'Hotel Rent',
  'Bus Fare',
  'Courier',
  'Other Expenses',
] as const;

export interface UserSheetColumn {
  id: string;
  ownerId: string;
  label: string;
  order: number;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface SheetRow {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  expenseDate: string; // YYYY-MM-DD
  description: string;
  location: string;
  amounts: Record<string, number>; // columnId -> numeric BDT amount
  rowTotal: number;
  notes: string;
  createdByUid: string;
  updatedByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface SheetRowInput {
  id?: string; // undefined when unsaved new row
  expenseDate: string;
  description: string;
  location: string;
  amounts: Record<string, number>;
  notes: string;
}

export interface ConveyanceRow {
  id: string;
  expenseDate: string; // YYYY-MM-DD
  fromLocation: string;
  toLocation: string;
  transportBy: string;
  purpose: string;
  amount: number;
}

export interface ConveyanceBill {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  refNo: string;
  billDate: string; // YYYY-MM-DD
  employeeName: string;
  designation: string;
  rows: ConveyanceRow[];
  totalAmount: number;
  totalInWordsBn: string;
  preparedBy: string;
  checkedBy: string;
  receivedBy: string;
  approvedBy: string;
  createdByUid: string;
  updatedByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ConveyanceBillInput {
  id?: string; // undefined when creating a new bill
  refNo: string;
  billDate: string;
  employeeName: string;
  designation: string;
  rows: ConveyanceRow[];
  preparedBy: string;
  checkedBy: string;
  receivedBy: string;
  approvedBy: string;
}

export type UserRole = 'admin' | 'user';
export type AuthProviderType = 'google' | 'password';
export type Language = 'en' | 'bn';

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'USER_CREATE'
  | 'USER_UPDATE'
  | 'USER_DISABLE'
  | 'USER_ENABLE';

export interface UserProfile {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  disabled: boolean;
  department?: string;
  notes?: string;
  authProvider: AuthProviderType;
  preferredLang: Language;
  createdByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface Expense {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerUsername: string;
  amount: number;
  currency: 'BDT';
  expenseDate: string; // YYYY-MM-DD
  category: string; // Free-form or user custom category
  description: string;
  location?: string; // Free-form starting point, destination, route, or place name
  notes: string;
  rawLine?: string; // Original pasted line preserved verbatim from bulk entry
  createdByUid: string;
  createdByName: string;
  updatedByUid: string;
  updatedByName: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface AuditLog {
  id: string;
  entityType: 'expense' | 'user';
  entityId: string;
  action: AuditAction;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  targetOwnerId: string;
  summary: string;
  changeDetail: string;
  previousAmount?: number;
  newAmount?: number;
  timestamp: unknown;
}

export interface ExpenseFormInput {
  amount: number;
  expenseDate: string;
  category: string;
  description: string;
  location?: string;
  notes: string;
  rawLine?: string;
  ownerId?: string;
}

export type ActivePage =
  | 'overview'
  | 'expenses'
  | 'sheet'
  | 'reports'
  | 'categories'
  | 'users'
  | 'audit';
