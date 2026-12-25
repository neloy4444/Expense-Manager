import {
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  getSecondaryAuth,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  DEFAULT_SHEET_COLUMNS,
  MASTER_ADMIN_EMAIL,
  type AuditAction,
  type AuditLog,
  type AuthProviderType,
  type ConveyanceBill,
  type ConveyanceBillInput,
  type ConveyanceRow,
  type Expense,
  type ExpenseFormInput,
  type Language,
  type SheetRow,
  type SheetRowInput,
  type UserCategory,
  type UserProfile,
  type UserSheetColumn,
} from '../shared/types';
import { numberToBengaliWords } from '../shared/bengaliWords';
import { sheetColumnSuggestionLabel } from '../shared/i18n';
import { mapLegacyCategoryToColumnId } from '../shared/ledgerAggregation';
import {
  computeConveyanceTotal,
  computeSheetRowTotal,
  LIMITS,
  normalizeUsername,
  safeIdSegment,
  validateConveyanceBillPayload,
  validateExpensePayload,
  validateNewUserInput,
  validateSheetRowPayload,
} from '../shared/validation';

export function isVerifiedMasterAdmin(user: FirebaseUser | null): boolean {
  return Boolean(
    user &&
      user.emailVerified === true &&
      user.email?.toLowerCase() === MASTER_ADMIN_EMAIL.toLowerCase(),
  );
}

export async function verifyMasterAdminSession(fbUser: FirebaseUser): Promise<{
  isMasterAdmin: boolean;
  unverifiedMasterEmail: boolean;
}> {
  const emailMatch = fbUser.email?.toLowerCase() === MASTER_ADMIN_EMAIL.toLowerCase();
  let claimsEmail = fbUser.email?.toLowerCase() ?? '';
  let claimsVerified = fbUser.emailVerified === true;

  try {
    // Force refresh ID token for Master Admin email so newly verified password
    // accounts immediately transmit email_verified: true to Firestore Rules.
    const tokenResult = await fbUser.getIdTokenResult(emailMatch);
    if (typeof tokenResult.claims.email === 'string') {
      claimsEmail = tokenResult.claims.email.toLowerCase();
    }
    claimsVerified = tokenResult.claims.email_verified === true;
  } catch {
    // Fall back to cached user fields if refresh is transiently unavailable
  }

  const tokenMatchesMaster = claimsEmail === MASTER_ADMIN_EMAIL.toLowerCase();

  if (!tokenMatchesMaster && !emailMatch) {
    return { isMasterAdmin: false, unverifiedMasterEmail: false };
  }

  if (!claimsVerified) {
    return { isMasterAdmin: false, unverifiedMasterEmail: true };
  }

  // Confirm with Express server using the refreshed Firebase ID token
  try {
    const idToken = await fbUser.getIdToken(false);
    const res = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (res.ok) {
      return { isMasterAdmin: true, unverifiedMasterEmail: false };
    }
    if (res.status === 403) {
      return { isMasterAdmin: false, unverifiedMasterEmail: false };
    }
  } catch {
    // If server check is temporarily unreachable, fall back to verified ID token claims
  }

  return { isMasterAdmin: tokenMatchesMaster && claimsVerified, unverifiedMasterEmail: false };
}

function buildAuditDoc(params: {
  id: string;
  entityType: 'expense' | 'user';
  entityId: string;
  action: AuditAction;
  actor: UserProfile;
  targetOwnerId: string;
  summary: string;
  changeDetail: string;
  previousAmount?: number;
  newAmount?: number;
}) {
  const payload: Record<string, unknown> = {
    id: params.id,
    entityType: params.entityType,
    entityId: params.entityId,
    action: params.action,
    actorUid: params.actor.uid,
    actorName: params.actor.displayName.slice(0, LIMITS.displayNameMax),
    actorRole: params.actor.role,
    targetOwnerId: params.targetOwnerId,
    summary: params.summary.slice(0, LIMITS.summaryMax),
    changeDetail: params.changeDetail.slice(0, LIMITS.changeDetailMax),
    timestamp: serverTimestamp(),
  };
  if (typeof params.previousAmount === 'number' && Number.isFinite(params.previousAmount)) {
    payload.previousAmount = Math.round(params.previousAmount * 100) / 100;
  }
  if (typeof params.newAmount === 'number' && Number.isFinite(params.newAmount)) {
    payload.newAmount = Math.round(params.newAmount * 100) / 100;
  }
  return payload;
}

// In-memory hint so onAuthStateChanged immediately picks up the Full Name entered
// on the Sign Up form even if it fires before ensureUserProfile() completes.
const pendingRegistrationMeta = new Map<
  string,
  { displayName: string; preferredLang: Language }
>();

export function setPendingRegistrationMeta(
  uid: string,
  meta: { displayName: string; preferredLang: Language },
): void {
  pendingRegistrationMeta.set(uid, meta);
}

export async function ensureUserProfile(
  fbUser: FirebaseUser,
  options?: {
    displayName?: string;
    username?: string;
    authProvider?: AuthProviderType;
    preferredLang?: Language;
  },
): Promise<UserProfile> {
  const userPath = `users/${fbUser.uid}`;
  const pendingMeta = pendingRegistrationMeta.get(fbUser.uid);
  let existingSnap;
  try {
    existingSnap = await getDoc(doc(db, 'users', fbUser.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const isMaster = isVerifiedMasterAdmin(fbUser);

  if (existingSnap.exists()) {
    pendingRegistrationMeta.delete(fbUser.uid);
    const profile = existingSnap.data() as UserProfile;
    // Keep /admins registry synced strictly for the verified Master Admin
    if (isMaster) {
      try {
        const adminRef = doc(db, 'admins', fbUser.uid);
        const adminSnap = await getDoc(adminRef);
        if (!adminSnap.exists()) {
          await setDoc(adminRef, {
            uid: fbUser.uid,
            email: fbUser.email ?? MASTER_ADMIN_EMAIL,
            grantedBy: fbUser.uid,
            createdAt: serverTimestamp(),
          });
        }
      } catch {
        // Non-fatal; isMasterAdmin() already grants access via verified email
      }
      return { ...profile, role: 'admin' };
    }
    // Never elevate a normal user's role on the client even if profile data were tampered
    return { ...profile, role: 'user' };
  }

  const email = (fbUser.email ?? `${fbUser.uid}@expense-app.internal`).toLowerCase();
  const baseName =
    options?.displayName?.trim() ||
    pendingMeta?.displayName?.trim() ||
    fbUser.displayName?.trim() ||
    email.split('@')[0] ||
    'Member';

  const uidSuffix = fbUser.uid.slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, '') || 'usr';
  let validUsername: string;
  if (options?.username) {
    const rawUname = normalizeUsername(options.username);
    validUsername =
      rawUname.length >= 3 ? rawUname.slice(0, 40) : `user_${uidSuffix}`.slice(0, 40);
  } else {
    const prefix = normalizeUsername((email.split('@')[0] || 'member').slice(0, 28));
    validUsername = `${prefix || 'member'}_${uidSuffix}`.slice(0, 40);
  }

  const authProvider: AuthProviderType =
    options?.authProvider ??
    (fbUser.providerData.some((p) => p.providerId === 'google.com')
      ? 'google'
      : 'password');

  const resolvedLang: Language =
    options?.preferredLang ?? pendingMeta?.preferredLang ?? 'en';

  const newProfileData = {
    uid: fbUser.uid,
    username: validUsername,
    displayName: baseName.slice(0, LIMITS.displayNameMax),
    email,
    // Strictly lock public self-registration to normal 'user' role
    role: isMaster ? 'admin' : 'user',
    disabled: false,
    authProvider,
    preferredLang: resolvedLang,
    createdByUid: fbUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', fbUser.uid), newProfileData);
    pendingRegistrationMeta.delete(fbUser.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }

  if (isMaster) {
    try {
      await setDoc(doc(db, 'admins', fbUser.uid), {
        uid: fbUser.uid,
        email,
        grantedBy: fbUser.uid,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  }

  return newProfileData as unknown as UserProfile;
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function updateOwnLanguage(uid: string, lang: Language): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferredLang: lang,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listExpenses(
  profile: UserProfile,
  maxRows = 500,
  verifiedMaster = false,
): Promise<Expense[]> {
  const path = 'expenses';
  try {
    // Only issue an unfiltered collection scan when the caller holds a verified Master Admin token.
    const canListAll = verifiedMaster && isVerifiedMasterAdmin(auth.currentUser);
    const q = canListAll
      ? query(collection(db, path), limit(maxRows))
      : query(
          collection(db, path),
          where('ownerId', '==', profile.uid),
          limit(maxRows),
        );

    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as Expense);
    items.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createExpenseWithAudit(
  input: ExpenseFormInput,
  actor: UserProfile,
  ownerProfile: UserProfile,
): Promise<Expense> {
  const check = validateExpensePayload(input);
  if (!check.ok) {
    throw new Error(check.errors.join(' '));
  }

  // Server-side validation call using Firebase ID token
  const token = await auth.currentUser?.getIdToken();
  if (token) {
    const res = await fetch('/api/expenses/validate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        amount: input.amount,
        expenseDate: input.expenseDate,
        category: input.category.trim(),
        description: input.description,
        location: input.location ?? '',
        notes: input.notes,
        rawLine: input.rawLine ?? '',
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { errors?: string[] } | null;
      throw new Error(errBody?.errors?.join(' ') || 'Server validation failed.');
    }
  }

  const expenseId = `exp_${safeIdSegment()}`;
  const auditId = `aud_${safeIdSegment()}`;
  const cleanAmount = Math.round(Number(input.amount) * 100) / 100;
  const cleanDescription = input.description.trim().slice(0, LIMITS.descriptionMax);
  const cleanCategory = input.category.trim().slice(0, LIMITS.categoryMax);
  const cleanLocation = (input.location ?? '').trim().slice(0, LIMITS.locationMax);
  const cleanNotes = input.notes.trim().slice(0, LIMITS.expenseNotesMax);
  const cleanRawLine = (input.rawLine ?? '').slice(0, LIMITS.rawLineMax);

  const expenseData: Record<string, unknown> = {
    id: expenseId,
    ownerId: ownerProfile.uid,
    ownerName: ownerProfile.displayName.slice(0, LIMITS.displayNameMax),
    ownerUsername: ownerProfile.username,
    amount: cleanAmount,
    currency: 'BDT' as const,
    expenseDate: input.expenseDate,
    category: cleanCategory,
    description: cleanDescription,
    location: cleanLocation,
    notes: cleanNotes,
    createdByUid: actor.uid,
    createdByName: actor.displayName.slice(0, LIMITS.displayNameMax),
    updatedByUid: actor.uid,
    updatedByName: actor.displayName.slice(0, LIMITS.displayNameMax),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanRawLine) {
    expenseData.rawLine = cleanRawLine;
  }

  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'expense',
    entityId: expenseId,
    action: 'CREATE',
    actor,
    targetOwnerId: ownerProfile.uid,
    summary: `Added "${cleanDescription}" (${cleanAmount} BDT) for ${ownerProfile.displayName}`,
    changeDetail: `Date: ${input.expenseDate} | Category: ${cleanCategory}${cleanLocation ? ` | Location: ${cleanLocation}` : ''}`,
    newAmount: cleanAmount,
  });

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'expenses', expenseId), expenseData);
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
    return expenseData as unknown as Expense;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `expenses/${expenseId}`);
  }
}

export async function bulkCreateExpensesWithAudit(
  inputs: ExpenseFormInput[],
  actor: UserProfile,
  ownerProfile: UserProfile,
): Promise<number> {
  if (inputs.length === 0) return 0;
  if (inputs.length > 200) {
    throw new Error('Maximum 200 rows per bulk save.');
  }

  for (let i = 0; i < inputs.length; i += 1) {
    const check = validateExpensePayload(inputs[i]);
    if (!check.ok) {
      throw new Error(`Row ${i + 1}: ${check.errors.join(' ')}`);
    }
  }

  // Server-side batch validation via Firebase ID token
  const token = await auth.currentUser?.getIdToken();
  if (token) {
    const res = await fetch('/api/expenses/validate-bulk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        items: inputs.map((item) => ({
          amount: item.amount,
          expenseDate: item.expenseDate,
          category: item.category.trim(),
          description: item.description.trim(),
          location: (item.location ?? '').trim(),
          notes: item.notes.trim(),
          rawLine: item.rawLine ?? '',
        })),
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as {
        error?: string;
        rowErrors?: { index: number; errors: string[] }[];
      } | null;
      if (errBody?.rowErrors?.length) {
        const first = errBody.rowErrors[0];
        throw new Error(`Row ${first.index + 1}: ${first.errors.join(' ')}`);
      }
      throw new Error(errBody?.error || 'Server bulk validation failed.');
    }
  }

  try {
    // Firestore batch limit is 500 writes; each row uses 2 writes (expense + auditLog).
    const chunkSize = 200;
    for (let start = 0; start < inputs.length; start += chunkSize) {
      const chunk = inputs.slice(start, start + chunkSize);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const expenseId = `exp_${safeIdSegment()}`;
        const auditId = `aud_${safeIdSegment()}`;
        const cleanAmount = Math.round(Number(item.amount) * 100) / 100;
        const cleanDescription = item.description.trim().slice(0, LIMITS.descriptionMax);
        const cleanCategory = item.category.trim().slice(0, LIMITS.categoryMax);
        const cleanLocation = (item.location ?? '').trim().slice(0, LIMITS.locationMax);
        const cleanNotes = item.notes.trim().slice(0, LIMITS.expenseNotesMax);
        const cleanRawLine = (item.rawLine ?? '').slice(0, LIMITS.rawLineMax);

        const expenseData: Record<string, unknown> = {
          id: expenseId,
          ownerId: ownerProfile.uid,
          ownerName: ownerProfile.displayName.slice(0, LIMITS.displayNameMax),
          ownerUsername: ownerProfile.username,
          amount: cleanAmount,
          currency: 'BDT' as const,
          expenseDate: item.expenseDate,
          category: cleanCategory,
          description: cleanDescription,
          location: cleanLocation,
          notes: cleanNotes,
          createdByUid: actor.uid,
          createdByName: actor.displayName.slice(0, LIMITS.displayNameMax),
          updatedByUid: actor.uid,
          updatedByName: actor.displayName.slice(0, LIMITS.displayNameMax),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanRawLine) {
          expenseData.rawLine = cleanRawLine;
        }

        const auditData = buildAuditDoc({
          id: auditId,
          entityType: 'expense',
          entityId: expenseId,
          action: 'CREATE',
          actor,
          targetOwnerId: ownerProfile.uid,
          summary: `Bulk added "${cleanDescription}" (${cleanAmount} BDT) for ${ownerProfile.displayName}`,
          changeDetail: `Date: ${item.expenseDate} | Category: ${cleanCategory}${cleanLocation ? ` | Location: ${cleanLocation}` : ''}`,
          newAmount: cleanAmount,
        });

        batch.set(doc(db, 'expenses', expenseId), expenseData);
        batch.set(doc(db, 'auditLogs', auditId), auditData);
      }
      await batch.commit();
    }
    return inputs.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'expenses');
  }
}

export async function updateExpenseWithAudit(
  existing: Expense,
  input: ExpenseFormInput,
  actor: UserProfile,
): Promise<void> {
  const check = validateExpensePayload(input);
  if (!check.ok) {
    throw new Error(check.errors.join(' '));
  }

  const auditId = `aud_${safeIdSegment()}`;
  const cleanAmount = Math.round(Number(input.amount) * 100) / 100;
  const cleanDescription = input.description.trim().slice(0, LIMITS.descriptionMax);
  const cleanCategory = input.category.trim().slice(0, LIMITS.categoryMax);
  const cleanLocation = (input.location ?? '').trim().slice(0, LIMITS.locationMax);
  const cleanNotes = input.notes.trim().slice(0, LIMITS.expenseNotesMax);

  const changes: string[] = [];
  if (existing.amount !== cleanAmount) {
    changes.push(`Amount: ${existing.amount} -> ${cleanAmount} BDT`);
  }
  if (existing.expenseDate !== input.expenseDate) {
    changes.push(`Date: ${existing.expenseDate} -> ${input.expenseDate}`);
  }
  if (existing.category !== cleanCategory) {
    changes.push(`Category: ${existing.category} -> ${cleanCategory}`);
  }
  if ((existing.location ?? '') !== cleanLocation) {
    changes.push(`Location updated`);
  }
  if (existing.description !== cleanDescription) {
    changes.push(`Description updated`);
  }
  if (existing.notes !== cleanNotes) {
    changes.push(`Notes updated`);
  }

  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'expense',
    entityId: existing.id,
    action: 'UPDATE',
    actor,
    targetOwnerId: existing.ownerId,
    summary: `Edited "${cleanDescription}" (${cleanAmount} BDT)`,
    changeDetail: changes.length > 0 ? changes.join(' | ') : 'Saved expense record',
    previousAmount: existing.amount,
    newAmount: cleanAmount,
  });

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'expenses', existing.id), {
      amount: cleanAmount,
      expenseDate: input.expenseDate,
      category: cleanCategory,
      description: cleanDescription,
      location: cleanLocation,
      notes: cleanNotes,
      updatedByUid: actor.uid,
      updatedByName: actor.displayName.slice(0, LIMITS.displayNameMax),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `expenses/${existing.id}`);
  }
}

// Private per-user custom categories (/users/{uid}/categories/{categoryId})
export async function listUserCategories(uid: string): Promise<UserCategory[]> {
  const path = `users/${uid}/categories`;
  try {
    const q = query(collection(db, 'users', uid, 'categories'), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as UserCategory);
    items.sort((a, b) => a.name.localeCompare(b.name));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createUserCategory(uid: string, name: string): Promise<UserCategory> {
  const cleanName = name.trim().slice(0, LIMITS.categoryMax);
  if (cleanName.length < 1) {
    throw new Error('Category name is required.');
  }
  const categoryId = `cat_${safeIdSegment()}`;
  const path = `users/${uid}/categories/${categoryId}`;
  const data = {
    id: categoryId,
    ownerId: uid,
    name: cleanName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'categories', categoryId), data);
    return data as unknown as UserCategory;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function renameUserCategory(
  uid: string,
  categoryId: string,
  name: string,
): Promise<void> {
  const cleanName = name.trim().slice(0, LIMITS.categoryMax);
  if (cleanName.length < 1) {
    throw new Error('Category name is required.');
  }
  const path = `users/${uid}/categories/${categoryId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'categories', categoryId), {
      name: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteUserCategory(uid: string, categoryId: string): Promise<void> {
  const path = `users/${uid}/categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'categories', categoryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Per-user customizable spreadsheet columns (/users/{uid}/sheetColumns/{columnId})
export async function listUserSheetColumns(uid: string): Promise<UserSheetColumn[]> {
  const path = `users/${uid}/sheetColumns`;
  try {
    const q = query(collection(db, 'users', uid, 'sheetColumns'), limit(LIMITS.sheetColumnsMax));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as UserSheetColumn);
    items.sort((a, b) => a.order - b.order);
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Seeds the 4 default spreadsheet columns (Food Cost, Vehicle Fare, Hotel Rent,
 * Other Expenses) ONLY ONCE for a user who has never initialized their sheet.
 * Respects subsequent deletes/renames/reordering by storing a per-UID flag.
 */
export async function ensureDefaultSheetColumns(
  uid: string,
  lang: Language,
): Promise<UserSheetColumn[]> {
  const existing = await listUserSheetColumns(uid);
  const flagKey = `expense-sheet-defaults-v1:${uid}`;
  if (existing.length > 0) {
    try {
      localStorage.setItem(flagKey, '1');
    } catch {
      // ignore storage errors
    }
    return existing;
  }

  let alreadySeeded = false;
  try {
    alreadySeeded = localStorage.getItem(flagKey) === '1';
  } catch {
    alreadySeeded = false;
  }
  if (alreadySeeded) return existing;

  const path = `users/${uid}/sheetColumns`;
  try {
    const batch = writeBatch(db);
    DEFAULT_SHEET_COLUMNS.forEach((name, idx) => {
      const colId = `col_${safeIdSegment()}`;
      batch.set(doc(db, 'users', uid, 'sheetColumns', colId), {
        id: colId,
        ownerId: uid,
        label: sheetColumnSuggestionLabel(name, lang),
        order: idx,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
    try {
      localStorage.setItem(flagKey, '1');
    } catch {
      // ignore
    }
    return listUserSheetColumns(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createUserSheetColumn(
  uid: string,
  label: string,
  order: number,
): Promise<UserSheetColumn> {
  const cleanLabel = label.trim().slice(0, LIMITS.categoryMax);
  if (cleanLabel.length < 1) {
    throw new Error('Column name is required.');
  }
  const safeOrder = Math.max(0, Math.min(1000, Math.round(order)));
  const columnId = `col_${safeIdSegment()}`;
  const path = `users/${uid}/sheetColumns/${columnId}`;
  const data = {
    id: columnId,
    ownerId: uid,
    label: cleanLabel,
    order: safeOrder,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'sheetColumns', columnId), data);
    return data as unknown as UserSheetColumn;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function renameUserSheetColumn(
  uid: string,
  columnId: string,
  label: string,
): Promise<void> {
  const cleanLabel = label.trim().slice(0, LIMITS.categoryMax);
  if (cleanLabel.length < 1) {
    throw new Error('Column name is required.');
  }
  const path = `users/${uid}/sheetColumns/${columnId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'sheetColumns', columnId), {
      label: cleanLabel,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reorderUserSheetColumns(
  uid: string,
  orderedColumnIds: string[],
): Promise<void> {
  const path = `users/${uid}/sheetColumns`;
  try {
    const batch = writeBatch(db);
    orderedColumnIds.forEach((colId, idx) => {
      batch.update(doc(db, 'users', uid, 'sheetColumns', colId), {
        order: idx,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteUserSheetColumn(
  uid: string,
  columnId: string,
): Promise<void> {
  const path = `users/${uid}/sheetColumns/${columnId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'sheetColumns', columnId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// Customizable tabular daily/trip expense rows (/sheetRows/{rowId})
export async function listSheetRows(
  profile: UserProfile,
  maxRows = 1000,
  verifiedMaster = false,
): Promise<SheetRow[]> {
  const path = 'sheetRows';
  try {
    const canListAll = verifiedMaster && isVerifiedMasterAdmin(auth.currentUser);
    const q = canListAll
      ? query(collection(db, path), limit(maxRows))
      : query(
          collection(db, path),
          where('ownerId', '==', profile.uid),
          limit(maxRows),
        );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as SheetRow);
    items.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

/**
 * Safely copies unmigrated legacy /expenses records into /sheetRows without
 * deleting or altering the original /expenses documents.
 */
export async function migrateLegacyExpensesToSheet(
  legacyExpenses: Expense[],
  columns: UserSheetColumn[],
  actor: UserProfile,
): Promise<number> {
  if (legacyExpenses.length === 0 || columns.length === 0) return 0;
  const inputs: SheetRowInput[] = legacyExpenses.map((exp) => {
    const targetColId = mapLegacyCategoryToColumnId(exp.category, columns);
    const amounts: Record<string, number> = {};
    if (targetColId && exp.amount > 0) {
      amounts[targetColId] = Math.round(exp.amount * 100) / 100;
    }
    const noteParts = [exp.notes?.trim() ?? ''];
    if (exp.category.trim()) {
      noteParts.push(`[${exp.category.trim()}]`);
    }
    return {
      expenseDate: exp.expenseDate,
      description: exp.description.trim().slice(0, LIMITS.descriptionMax),
      location: (exp.location ?? '').trim().slice(0, LIMITS.locationMax),
      amounts,
      notes: noteParts.filter(Boolean).join(' ').slice(0, LIMITS.sheetNotesMax),
    };
  });

  return saveSheetRowsBatch(
    inputs,
    actor,
    columns.map((c) => c.id),
  );
}

export async function saveSheetRowsBatch(
  rows: SheetRowInput[],
  actor: UserProfile,
  activeColumnIds: string[],
): Promise<number> {
  if (rows.length === 0) return 0;

  const activeSet = new Set(activeColumnIds);

  for (let i = 0; i < rows.length; i += 1) {
    const sanitizedAmounts: Record<string, number> = {};
    for (const [k, v] of Object.entries(rows[i].amounts)) {
      if (activeSet.has(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        sanitizedAmounts[k] = Math.round(v * 100) / 100;
      }
    }
    const check = validateSheetRowPayload({
      expenseDate: rows[i].expenseDate,
      description: rows[i].description.trim(),
      location: rows[i].location.trim(),
      amounts: sanitizedAmounts,
      notes: rows[i].notes.trim(),
    });
    if (!check.ok) {
      throw new Error(`Row ${i + 1}: ${check.errors.join(' ')}`);
    }
  }

  try {
    // Each row uses 1 write, plus 1 audit log summary per chunk.
    const chunkSize = 400;
    let totalSaved = 0;
    let grandDelta = 0;

    for (let start = 0; start < rows.length; start += chunkSize) {
      const chunk = rows.slice(start, start + chunkSize);
      const batch = writeBatch(db);

      for (const item of chunk) {
        const cleanAmounts: Record<string, number> = {};
        for (const [colId, val] of Object.entries(item.amounts)) {
          if (
            activeSet.has(colId) &&
            typeof val === 'number' &&
            Number.isFinite(val) &&
            val > 0
          ) {
            cleanAmounts[colId] = Math.round(val * 100) / 100;
          }
        }
        const rowTotal = computeSheetRowTotal(cleanAmounts, activeColumnIds);
        grandDelta += rowTotal;

        const cleanDesc = item.description.trim().slice(0, LIMITS.descriptionMax);
        const cleanLoc = item.location.trim().slice(0, LIMITS.locationMax);
        const cleanNotes = item.notes.trim().slice(0, LIMITS.sheetNotesMax);

        if (item.id) {
          batch.update(doc(db, 'sheetRows', item.id), {
            expenseDate: item.expenseDate,
            description: cleanDesc,
            location: cleanLoc,
            amounts: cleanAmounts,
            rowTotal,
            notes: cleanNotes,
            updatedByUid: actor.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          const rowId = `srow_${safeIdSegment()}`;
          batch.set(doc(db, 'sheetRows', rowId), {
            id: rowId,
            ownerId: actor.uid,
            ownerName: actor.displayName.slice(0, LIMITS.displayNameMax),
            ownerUsername: actor.username,
            expenseDate: item.expenseDate,
            description: cleanDesc,
            location: cleanLoc,
            amounts: cleanAmounts,
            rowTotal,
            notes: cleanNotes,
            createdByUid: actor.uid,
            updatedByUid: actor.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        totalSaved += 1;
      }

      const auditId = `aud_${safeIdSegment()}`;
      batch.set(
        doc(db, 'auditLogs', auditId),
        buildAuditDoc({
          id: auditId,
          entityType: 'expense',
          entityId: `sheet_${actor.uid}`.slice(0, 128),
          action: 'UPDATE',
          actor,
          targetOwnerId: actor.uid,
          summary: `Saved ${chunk.length} tabular sheet row(s) (${Math.round(grandDelta * 100) / 100} BDT)`,
          changeDetail: `Expense Sheet batch save by ${actor.displayName}`,
          newAmount: Math.min(LIMITS.amountMax, Math.round(grandDelta * 100) / 100),
        }),
      );

      await batch.commit();
    }

    return totalSaved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sheetRows');
  }
}

export async function deleteSheetRowWithAudit(
  row: SheetRow,
  actor: UserProfile,
): Promise<void> {
  const auditId = `aud_${safeIdSegment()}`;
  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'expense',
    entityId: row.id,
    action: 'DELETE',
    actor,
    targetOwnerId: row.ownerId,
    summary: `Deleted sheet row "${row.description || row.expenseDate}" (${row.rowTotal} BDT)`,
    changeDetail: `Date: ${row.expenseDate}${row.location ? ` | Location: ${row.location}` : ''}`,
    previousAmount: Math.min(LIMITS.amountMax, row.rowTotal),
  });
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'sheetRows', row.id));
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `sheetRows/${row.id}`);
  }
}

// Printable Conveyance Bills (/conveyanceBills/{billId})
export async function listConveyanceBills(
  profile: UserProfile,
  maxRows = 200,
  verifiedMaster = false,
): Promise<ConveyanceBill[]> {
  const path = 'conveyanceBills';
  try {
    const canListAll = verifiedMaster && isVerifiedMasterAdmin(auth.currentUser);
    const q = canListAll
      ? query(collection(db, path), limit(maxRows))
      : query(
          collection(db, path),
          where('ownerId', '==', profile.uid),
          limit(maxRows),
        );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as ConveyanceBill);
    items.sort((a, b) => b.billDate.localeCompare(a.billDate) || b.id.localeCompare(a.id));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveConveyanceBillWithAudit(
  input: ConveyanceBillInput,
  actor: UserProfile,
): Promise<ConveyanceBill> {
  const cleanRows: ConveyanceRow[] = input.rows.map((r) => ({
    id: r.id && r.id.trim() ? r.id.trim().slice(0, 64) : `crow_${safeIdSegment()}`,
    expenseDate: r.expenseDate,
    fromLocation: (r.fromLocation ?? '').trim().slice(0, LIMITS.conveyanceFieldMax),
    toLocation: (r.toLocation ?? '').trim().slice(0, LIMITS.conveyanceFieldMax),
    transportBy: (r.transportBy ?? '').trim().slice(0, LIMITS.conveyanceFieldMax),
    purpose: (r.purpose ?? '').trim().slice(0, LIMITS.conveyancePurposeMax),
    amount:
      typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0
        ? Math.round(r.amount * 100) / 100
        : 0,
  }));

  const cleanRefNo = (input.refNo ?? '').trim().slice(0, LIMITS.conveyanceRefMax);
  const cleanEmployeeName = (input.employeeName ?? '').trim().slice(0, LIMITS.conveyanceNameMax);
  const cleanDesignation = (input.designation ?? '').trim().slice(0, LIMITS.conveyanceNameMax);
  const cleanPreparedBy = (input.preparedBy ?? '').trim().slice(0, LIMITS.conveyanceNameMax);
  const cleanCheckedBy = (input.checkedBy ?? '').trim().slice(0, LIMITS.conveyanceNameMax);
  const cleanReceivedBy = (input.receivedBy ?? '').trim().slice(0, LIMITS.conveyanceNameMax);
  const cleanApprovedBy = (input.approvedBy ?? '').trim().slice(0, LIMITS.conveyanceNameMax);

  const check = validateConveyanceBillPayload({
    refNo: cleanRefNo,
    billDate: input.billDate,
    employeeName: cleanEmployeeName,
    designation: cleanDesignation,
    rows: cleanRows,
    preparedBy: cleanPreparedBy,
    checkedBy: cleanCheckedBy,
    receivedBy: cleanReceivedBy,
    approvedBy: cleanApprovedBy,
  });
  if (!check.ok) {
    throw new Error(check.errors.join(' '));
  }

  const totalAmount = computeConveyanceTotal(cleanRows);
  const totalInWordsBn = numberToBengaliWords(totalAmount).slice(0, LIMITS.conveyanceWordsMax);
  const auditId = `aud_${safeIdSegment()}`;
  const isUpdate = Boolean(input.id);
  const billId = input.id ?? `cbill_${safeIdSegment()}`;

  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'expense',
    entityId: billId,
    action: isUpdate ? 'UPDATE' : 'CREATE',
    actor,
    targetOwnerId: actor.uid,
    summary: `${isUpdate ? 'Updated' : 'Created'} Conveyance Bill${cleanRefNo ? ` (${cleanRefNo})` : ''} — ${totalAmount} BDT`,
    changeDetail: `Date: ${input.billDate} | Rows: ${cleanRows.length}${cleanEmployeeName ? ` | Name: ${cleanEmployeeName}` : ''}`,
    newAmount: Math.min(LIMITS.amountMax, totalAmount),
  });

  try {
    const batch = writeBatch(db);
    if (isUpdate) {
      batch.update(doc(db, 'conveyanceBills', billId), {
        refNo: cleanRefNo,
        billDate: input.billDate,
        employeeName: cleanEmployeeName,
        designation: cleanDesignation,
        rows: cleanRows,
        totalAmount,
        totalInWordsBn,
        preparedBy: cleanPreparedBy,
        checkedBy: cleanCheckedBy,
        receivedBy: cleanReceivedBy,
        approvedBy: cleanApprovedBy,
        updatedByUid: actor.uid,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'auditLogs', auditId), auditData);
      await batch.commit();
      return {
        id: billId,
        ownerId: actor.uid,
        ownerName: actor.displayName.slice(0, LIMITS.displayNameMax),
        ownerUsername: actor.username,
        refNo: cleanRefNo,
        billDate: input.billDate,
        employeeName: cleanEmployeeName,
        designation: cleanDesignation,
        rows: cleanRows,
        totalAmount,
        totalInWordsBn,
        preparedBy: cleanPreparedBy,
        checkedBy: cleanCheckedBy,
        receivedBy: cleanReceivedBy,
        approvedBy: cleanApprovedBy,
        createdByUid: actor.uid,
        updatedByUid: actor.uid,
        createdAt: null,
        updatedAt: null,
      };
    }

    const createPayload = {
      id: billId,
      ownerId: actor.uid,
      ownerName: actor.displayName.slice(0, LIMITS.displayNameMax),
      ownerUsername: actor.username,
      refNo: cleanRefNo,
      billDate: input.billDate,
      employeeName: cleanEmployeeName,
      designation: cleanDesignation,
      rows: cleanRows,
      totalAmount,
      totalInWordsBn,
      preparedBy: cleanPreparedBy,
      checkedBy: cleanCheckedBy,
      receivedBy: cleanReceivedBy,
      approvedBy: cleanApprovedBy,
      createdByUid: actor.uid,
      updatedByUid: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, 'conveyanceBills', billId), createPayload);
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
    return createPayload as unknown as ConveyanceBill;
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, `conveyanceBills/${billId}`);
  }
}

export async function deleteConveyanceBillWithAudit(
  bill: ConveyanceBill,
  actor: UserProfile,
): Promise<void> {
  const auditId = `aud_${safeIdSegment()}`;
  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'expense',
    entityId: bill.id,
    action: 'DELETE',
    actor,
    targetOwnerId: bill.ownerId,
    summary: `Deleted Conveyance Bill${bill.refNo ? ` (${bill.refNo})` : ''} (${bill.totalAmount} BDT)`,
    changeDetail: `Date: ${bill.billDate} | Rows: ${bill.rows?.length ?? 0}`,
    previousAmount: Math.min(LIMITS.amountMax, bill.totalAmount),
  });
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'conveyanceBills', bill.id));
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `conveyanceBills/${bill.id}`);
  }
}

export async function deleteExpenseWithAudit(
  expense: Expense,
  actor: UserProfile,
): Promise<void> {
  const auditId = `aud_${safeIdSegment()}`;
  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'expense',
    entityId: expense.id,
    action: 'DELETE',
    actor,
    targetOwnerId: expense.ownerId,
    summary: `Deleted "${expense.description}" (${expense.amount} BDT)`,
    changeDetail: `Original date: ${expense.expenseDate} | Category: ${expense.category} | Owner: ${expense.ownerName}`,
    previousAmount: expense.amount,
  });

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'expenses', expense.id));
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `expenses/${expense.id}`);
  }
}

export async function listUsersAdmin(maxRows = 200): Promise<UserProfile[]> {
  if (!isVerifiedMasterAdmin(auth.currentUser)) {
    throw new Error('Master Admin access required.');
  }
  try {
    const q = query(collection(db, 'users'), limit(maxRows));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as UserProfile);
    list.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function adminCreateUserAccount(
  input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    department?: string;
    notes?: string;
  },
  actor: UserProfile,
): Promise<UserProfile> {
  if (!isVerifiedMasterAdmin(auth.currentUser)) {
    throw new Error('Only the verified Master Admin can create user accounts.');
  }

  const check = validateNewUserInput(input);
  if (!check.ok) {
    throw new Error(check.errors.join(' '));
  }

  const cleanEmail = input.email.trim().toLowerCase();
  const cleanUsername = normalizeUsername(input.username);
  const cleanName = input.displayName.trim().slice(0, LIMITS.displayNameMax);

  // Enforce server-side Master Admin check & payload validation before creating account
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Authentication required.');
  }
  const validateRes = await fetch('/api/admin/users/validate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      displayName: cleanName,
      username: cleanUsername,
      email: cleanEmail,
      password: input.password,
      department: input.department ?? '',
      notes: input.notes ?? '',
    }),
  });
  if (!validateRes.ok) {
    const errBody = (await validateRes.json().catch(() => null)) as {
      error?: string;
      errors?: string[];
    } | null;
    throw new Error(
      errBody?.errors?.join(' ') || errBody?.error || 'Server denied user creation.',
    );
  }

  const secondaryAuth = getSecondaryAuth();

  let createdUid: string;
  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      cleanEmail,
      input.password,
    );
    createdUid = cred.user.uid;
  } finally {
    await firebaseSignOut(secondaryAuth).catch(() => {});
  }

  const profileData: Record<string, unknown> = {
    uid: createdUid,
    username: cleanUsername,
    displayName: cleanName,
    email: cleanEmail,
    role: 'user',
    disabled: false,
    department: (input.department ?? '').trim().slice(0, LIMITS.departmentMax),
    notes: (input.notes ?? '').trim().slice(0, LIMITS.userNotesMax),
    authProvider: 'password',
    preferredLang: 'en',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const auditId = `aud_${safeIdSegment()}`;
  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'user',
    entityId: createdUid,
    action: 'USER_CREATE',
    actor,
    targetOwnerId: createdUid,
    summary: `Created user account "${cleanName}" (@${cleanUsername})`,
    changeDetail: `Email: ${cleanEmail}${input.department ? ` | Department: ${input.department.trim()}` : ''}`,
  });

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', createdUid), profileData);
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
    return profileData as unknown as UserProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${createdUid}`);
  }
}

export async function adminUpdateUserProfile(
  target: UserProfile,
  updates: {
    displayName: string;
    username: string;
    department: string;
    notes: string;
    disabled: boolean;
  },
  actor: UserProfile,
): Promise<void> {
  if (!isVerifiedMasterAdmin(auth.currentUser)) {
    throw new Error('Only the verified Master Admin can manage user accounts.');
  }

  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Authentication required.');
  }
  const verifyRes = await fetch('/api/admin/verify', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!verifyRes.ok) {
    throw new Error('Server denied Master Admin access.');
  }

  const cleanName = updates.displayName.trim().slice(0, LIMITS.displayNameMax);
  const cleanUsername = normalizeUsername(updates.username);
  if (cleanName.length < 1 || cleanUsername.length < 3) {
    throw new Error('Name and valid username (3-40 chars) are required.');
  }

  let action: AuditAction = 'USER_UPDATE';
  if (target.disabled !== updates.disabled) {
    action = updates.disabled ? 'USER_DISABLE' : 'USER_ENABLE';
  }

  const auditId = `aud_${safeIdSegment()}`;
  const auditData = buildAuditDoc({
    id: auditId,
    entityType: 'user',
    entityId: target.uid,
    action,
    actor,
    targetOwnerId: target.uid,
    summary:
      action === 'USER_DISABLE'
        ? `Disabled user "${cleanName}" (@${cleanUsername})`
        : action === 'USER_ENABLE'
          ? `Re-enabled user "${cleanName}" (@${cleanUsername})`
          : `Updated user "${cleanName}" (@${cleanUsername})`,
    changeDetail: `Status: ${updates.disabled ? 'Disabled' : 'Active'}${updates.department ? ` | Dept: ${updates.department.trim()}` : ''}`,
  });

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', target.uid), {
      displayName: cleanName,
      username: cleanUsername,
      department: updates.department.trim().slice(0, LIMITS.departmentMax),
      notes: updates.notes.trim().slice(0, LIMITS.userNotesMax),
      disabled: updates.disabled,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'auditLogs', auditId), auditData);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
  }
}

export async function listAuditLogsAdmin(maxRows = 250): Promise<AuditLog[]> {
  if (!isVerifiedMasterAdmin(auth.currentUser)) {
    throw new Error('Master Admin access required.');
  }
  try {
    const q = query(
      collection(db, 'auditLogs'),
      orderBy('timestamp', 'desc'),
      limit(maxRows),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'auditLogs');
  }
}

export async function exportReportCsvViaServer(
  title: string,
  rows: Expense[],
  totalAmount: number,
): Promise<void> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Authentication required to export reports.');
  }

  const res = await fetch('/api/reports/export', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title,
      totalAmount,
      rows: rows.map((r) => ({
        ownerId: r.ownerId,
        expenseDate: r.expenseDate,
        category: r.category,
        description: r.description,
        location: r.location ?? '',
        amount: r.amount,
        ownerName: r.ownerName,
        ownerUsername: r.ownerUsername,
        createdByName: r.createdByName,
        updatedByName: r.updatedByName,
        notes: r.notes,
      })),
    }),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || 'Failed to generate CSV report.');
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title.toLowerCase().replace(/[^a-z0-9-_]/g, '-')}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
