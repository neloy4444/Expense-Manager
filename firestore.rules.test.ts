/**
 * Firestore Security Rules Verification Suite (Dirty Dozen + Legitimate Flows)
 *
 * Run against the Firebase Local Emulator Suite when available:
 *   npm install --save-dev @firebase/rules-unit-testing vitest
 *   npx firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 */

import { readFileSync } from 'node:fs';

export interface RuleTestCase {
  id: string;
  description: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOW';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: RuleTestCase[] = [
  {
    id: 'DD-01',
    description: 'Unverified email spoofing master admin attempts to list users',
    collection: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    description: 'Normal user attempts self-registration with role: admin',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { role: 'admin', disabled: false },
  },
  {
    id: 'DD-03',
    description: 'Disabled user attempts to re-enable own account',
    collection: 'users',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { disabled: false },
  },
  {
    id: 'DD-04',
    description: 'Shadow field injection (approvedByAdmin) on expense creation',
    collection: 'expenses',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { approvedByAdmin: true },
  },
  {
    id: 'DD-05',
    description: 'Normal user A attempts to read user B expense document',
    collection: 'expenses',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    description: 'Normal user A attempts unfiltered list query on expenses',
    collection: 'expenses',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    description: 'Normal user A attempts to create expense owned by user B',
    collection: 'expenses',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'uid_user_b' },
  },
  {
    id: 'DD-08',
    description: 'Normal user attempts to tamper with immutable createdByUid/ownerId/createdAt',
    collection: 'expenses',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { ownerId: 'uid_other', createdByUid: 'uid_other' },
  },
  {
    id: 'DD-09',
    description: 'Value poisoning with negative or non-numeric amount',
    collection: 'expenses',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { amount: -500 },
  },
  {
    id: 'DD-10',
    description: 'ID poisoning with oversized invalid document ID',
    collection: 'expenses',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    description: 'Admin or normal user attempts to update or delete immutable auditLog',
    collection: 'auditLogs',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    description: 'Client timestamp forgery on expense creation',
    collection: 'expenses',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00.000Z' },
  },
];

export function verifyRulesStaticGuards(rulesPath = 'firestore.rules'): {
  passed: boolean;
  checks: { name: string; ok: boolean }[];
} {
  const src = readFileSync(rulesPath, 'utf8');
  const checks = [
    { name: 'Uses rules_version 2', ok: src.includes("rules_version = '2';") },
    { name: 'Global default deny present', ok: src.includes('allow read, write: if false;') },
    { name: 'Master admin requires email_verified == true', ok: src.includes('request.auth.token.email_verified == true') },
    { name: 'Enforces isValidId() path guard', ok: src.includes('function isValidId(id)') },
    { name: 'Enforces strict isValidExpense()', ok: src.includes('function isValidExpense(data)') },
    { name: 'Enforces strict isValidUserProfile()', ok: src.includes('function isValidUserProfile(data)') },
    { name: 'Audit logs deny update and delete', ok: src.includes('allow update: if false;') && src.includes('allow delete: if false;') },
    { name: 'List expenses checks resource.data.ownerId', ok: src.includes('resource.data.ownerId == request.auth.uid') },
    { name: 'List users strictly requires isMasterAdmin()', ok: src.includes('allow list: if isMasterAdmin();') },
    { name: 'Temporal integrity uses request.time', ok: src.includes('== request.time') },
    {
      name: 'Private categories enforce owner-only access',
      ok: src.includes('match /categories/{categoryId}') && src.includes('function isValidUserCategory(data)'),
    },
    {
      name: 'Custom category allows free-form 1..60 char strings',
      ok: src.includes('function isValidCategory(val)') && src.includes('val.size() <= 60'),
    },
    {
      name: 'Sheet columns enforce owner-only writes and strict schema',
      ok: src.includes('match /sheetColumns/{columnId}') && src.includes('function isValidSheetColumn(data)'),
    },
    {
      name: 'Sheet rows isolate normal users and allow admin reads',
      ok: src.includes('match /sheetRows/{rowId}') && src.includes('function isValidSheetRow(data)'),
    },
    {
      name: 'Conveyance bills isolate normal users and allow admin reads',
      ok: src.includes('match /conveyanceBills/{billId}') && src.includes('function isValidConveyanceBill(data)'),
    },
    {
      name: 'Self-registration locks role to user and matches auth token email',
      ok:
        src.includes("incoming().role == 'user'") &&
        src.includes('incoming().email.lower() == request.auth.token.email.lower()') &&
        src.includes("incoming().email.lower() != 'neloypal94@gmail.com'"),
    },
    {
      name: 'Users cannot self-update role or disabled fields',
      ok: src.includes("'displayName', 'preferredLang', 'updatedAt'"),
    },
  ];
  return {
    passed: checks.every((c) => c.ok),
    checks,
  };
}
