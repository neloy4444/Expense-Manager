/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  MailWarning,
  Menu,
  Plus,
  Users,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { AuditLogView } from './components/AuditLogView';
import { ConveyanceBillView } from './components/ConveyanceBillView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { ReportsView } from './components/ReportsView';
import { Sidebar } from './components/Sidebar';
import { UsersView } from './components/UsersView';
import { auth } from './lib/firebase';
import {
  adminCreateUserAccount,
  adminUpdateUserProfile,
  deleteConveyanceBillWithAudit,
  ensureUserProfile,
  listAuditLogsAdmin,
  listConveyanceBills,
  listExpenses,
  listSheetRows,
  listUsersAdmin,
  listUserSheetColumns,
  saveConveyanceBillWithAudit,
  updateOwnLanguage,
  verifyMasterAdminSession,
} from './lib/dataService';
import { TRANSLATIONS } from './shared/i18n';
import { buildUnifiedLedger } from './shared/ledgerAggregation';
import type {
  ActivePage,
  AuditLog,
  ConveyanceBill,
  ConveyanceBillInput,
  Expense,
  Language,
  SheetRow,
  UserProfile,
} from './shared/types';

const VALID_PAGES: ActivePage[] = [
  'overview',
  'expenses',
  'sheet',
  'reports',
  'users',
  'audit',
];

function readHashPage(): ActivePage {
  const hash = window.location.hash.replace(/^#\/?/, '').trim() as ActivePage;
  if (hash === 'sheet') return 'expenses';
  return VALID_PAGES.includes(hash) ? hash : 'overview';
}

function ExpenseManagerApp() {
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isMasterAdmin, setIsMasterAdmin] = useState(false);
  const [unverifiedMasterEmail, setUnverifiedMasterEmail] = useState(false);
  const [sendingVerification, setSendingVerification] = useState(false);
  const [lang, setLang] = useState<Language>(() => {
    const saved = localStorage.getItem('expense-manager-lang');
    return saved === 'bn' ? 'bn' : 'en';
  });

  const [activePage, setActivePage] = useState<ActivePage>(() => readHashPage());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [disabledBanner, setDisabledBanner] = useState(false);

  const [conveyanceBills, setConveyanceBills] = useState<ConveyanceBill[]>([]);
  const [legacyExpenses, setLegacyExpenses] = useState<Expense[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [allColumnLabels, setAllColumnLabels] = useState<Map<string, string>>(
    () => new Map(),
  );
  const [sheetRows, setSheetRows] = useState<SheetRow[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [newBillSignal, setNewBillSignal] = useState(0);

  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const t = TRANSLATIONS[lang];

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const handleChangeLang = useCallback(
    async (next: Language) => {
      setLang(next);
      localStorage.setItem('expense-manager-lang', next);
      if (profile && !profile.disabled) {
        try {
          await updateOwnLanguage(profile.uid, next);
        } catch {
          // Non-fatal preference sync
        }
      }
    },
    [profile],
  );

  const navigateTo = useCallback((page: ActivePage) => {
    const target = page === 'sheet' ? 'expenses' : page;
    setActivePage(target);
    if (window.location.hash !== `#${target}`) {
      window.location.hash = `#${target}`;
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setActivePage(readHashPage());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!authReady || !profile) return;
    if (!isMasterAdmin && (activePage === 'users' || activePage === 'audit')) {
      navigateTo('overview');
    }
  }, [authReady, profile, isMasterAdmin, activePage, navigateTo]);

  const loadWorkspaceData = useCallback(
    async (userProfile: UserProfile, verifiedMaster: boolean, activeLang: Language) => {
      setLoadingData(true);
      try {
        if (verifiedMaster) {
          const [billsRes, expRes, usersRes, logsRes, colsRes, sRowsRes] =
            await Promise.allSettled([
              listConveyanceBills(userProfile, 200, true),
              listExpenses(userProfile, 500, true),
              listUsersAdmin(200),
              listAuditLogsAdmin(250),
              listUserSheetColumns(userProfile.uid),
              listSheetRows(userProfile, 1000, true),
            ]);

          if (billsRes.status === 'fulfilled') setConveyanceBills(billsRes.value);
          else showToast('error', billsRes.reason instanceof Error ? billsRes.reason.message : TRANSLATIONS[activeLang].somethingWentWrong);

          if (expRes.status === 'fulfilled') setLegacyExpenses(expRes.value);
          else showToast('error', expRes.reason instanceof Error ? expRes.reason.message : TRANSLATIONS[activeLang].somethingWentWrong);

          const loadedUsers = usersRes.status === 'fulfilled' ? usersRes.value : [];
          if (usersRes.status === 'fulfilled') setUsers(loadedUsers);
          else showToast('error', usersRes.reason instanceof Error ? usersRes.reason.message : TRANSLATIONS[activeLang].permissionDeniedNote);

          if (logsRes.status === 'fulfilled') setAuditLogs(logsRes.value);

          const ownCols = colsRes.status === 'fulfilled' ? colsRes.value : [];
          const loadedRows = sRowsRes.status === 'fulfilled' ? sRowsRes.value : [];
          setSheetRows(loadedRows);

          // Hydrate preserved sheet column labels for unmigrated rows shown in Overview/Reports
          const labelMap = new Map<string, string>();
          for (const col of ownCols) {
            labelMap.set(col.id, col.label);
          }
          const otherUids = Array.from(
            new Set(
              loadedRows
                .map((r) => r.ownerId)
                .filter((uid) => uid && uid !== userProfile.uid),
            ),
          );
          if (otherUids.length > 0) {
            const otherColsResults = await Promise.allSettled(
              otherUids.map((uid) => listUserSheetColumns(uid)),
            );
            for (const res of otherColsResults) {
              if (res.status === 'fulfilled') {
                for (const c of res.value) {
                  labelMap.set(c.id, c.label);
                }
              }
            }
          }
          setAllColumnLabels(labelMap);
        } else {
          const [billsRes, expRes, colsRes, sRowsRes] = await Promise.allSettled([
            listConveyanceBills(userProfile, 200, false),
            listExpenses(userProfile, 500, false),
            listUserSheetColumns(userProfile.uid),
            listSheetRows(userProfile, 1000, false),
          ]);

          if (billsRes.status === 'fulfilled') setConveyanceBills(billsRes.value);
          else showToast('error', billsRes.reason instanceof Error ? billsRes.reason.message : TRANSLATIONS[activeLang].somethingWentWrong);

          if (expRes.status === 'fulfilled') setLegacyExpenses(expRes.value);
          else showToast('error', expRes.reason instanceof Error ? expRes.reason.message : TRANSLATIONS[activeLang].somethingWentWrong);

          const ownCols = colsRes.status === 'fulfilled' ? colsRes.value : [];
          const labelMap = new Map<string, string>();
          for (const col of ownCols) {
            labelMap.set(col.id, col.label);
          }
          setAllColumnLabels(labelMap);

          if (sRowsRes.status === 'fulfilled') setSheetRows(sRowsRes.value);
          setUsers([userProfile]);
          setAuditLogs([]);
        }
      } catch (err) {
        showToast(
          'error',
          err instanceof Error ? err.message : TRANSLATIONS[activeLang].somethingWentWrong,
        );
      } finally {
        setLoadingData(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setAuthReady(false);
      if (!fbUser) {
        setProfile(null);
        setIsMasterAdmin(false);
        setUnverifiedMasterEmail(false);
        setConveyanceBills([]);
        setLegacyExpenses([]);
        setUsers([]);
        setAuditLogs([]);
        setAllColumnLabels(new Map());
        setSheetRows([]);
        const currentHash = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
        if (
          currentHash !== 'login' &&
          currentHash !== 'register' &&
          currentHash !== 'signup' &&
          currentHash !== 'forgot-password' &&
          currentHash !== 'forgot'
        ) {
          setActivePage('overview');
          window.location.hash = '#login';
        }
        setAuthReady(true);
        return;
      }

      try {
        const { isMasterAdmin: master, unverifiedMasterEmail: unverified } =
          await verifyMasterAdminSession(fbUser);
        setUnverifiedMasterEmail(unverified);

        const userProfile = await ensureUserProfile(fbUser);
        if (userProfile.disabled && !master) {
          setDisabledBanner(true);
          await signOut(auth);
          setProfile(null);
          setIsMasterAdmin(false);
          setAuthReady(true);
          return;
        }
        setDisabledBanner(false);
        setIsMasterAdmin(master);
        setProfile(userProfile);

        const resolvedLang: Language =
          userProfile.preferredLang === 'en' || userProfile.preferredLang === 'bn'
            ? userProfile.preferredLang
            : lang;
        setLang(resolvedLang);
        localStorage.setItem('expense-manager-lang', resolvedLang);

        const rawHash = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
        const isAuthHash =
          rawHash === 'login' ||
          rawHash === 'register' ||
          rawHash === 'signup' ||
          rawHash === 'forgot-password' ||
          rawHash === 'forgot';
        const requestedPage = readHashPage();
        if (isAuthHash || (!master && (requestedPage === 'users' || requestedPage === 'audit'))) {
          navigateTo('overview');
        }

        await loadWorkspaceData(userProfile, master, resolvedLang);
      } catch (err) {
        console.error('Auth profile hydration failed:', err);
        showToast('error', TRANSLATIONS[lang].permissionDeniedNote);
        setProfile(null);
        setIsMasterAdmin(false);
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  const unifiedEntries = useMemo(
    () => buildUnifiedLedger(sheetRows, legacyExpenses, allColumnLabels, conveyanceBills),
    [sheetRows, legacyExpenses, allColumnLabels, conveyanceBills],
  );

  const refreshAuditLogs = async () => {
    if (!profile || !isMasterAdmin) return;
    setLoadingAudit(true);
    try {
      const logs = await listAuditLogsAdmin(250);
      setAuditLogs(logs);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleSaveConveyanceBill = async (input: ConveyanceBillInput) => {
    if (!profile) {
      throw new Error('Authentication required.');
    }
    const saved = await saveConveyanceBillWithAudit(input, profile);
    const refreshed = await listConveyanceBills(profile, 200, isMasterAdmin);
    setConveyanceBills(refreshed);
    showToast('success', t.cbSavedSuccess);
    return refreshed.find((b) => b.id === saved.id) ?? saved;
  };

  const handleDeleteConveyanceBill = async (bill: ConveyanceBill) => {
    if (!profile) return;
    await deleteConveyanceBillWithAudit(bill, profile);
    const refreshed = await listConveyanceBills(profile, 200, isMasterAdmin);
    setConveyanceBills(refreshed);
    showToast('success', t.cbDeletedSuccess);
  };

  const handleHeaderNewBill = () => {
    navigateTo('expenses');
    setNewBillSignal((n) => n + 1);
  };

  const handleCreateUser = async (input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    department?: string;
    notes?: string;
  }) => {
    if (!profile || !isMasterAdmin) return;
    await adminCreateUserAccount(input, profile);
    showToast('success', t.userCreatedNote);
    await loadWorkspaceData(profile, isMasterAdmin, lang);
  };

  const handleUpdateUser = async (
    target: UserProfile,
    updates: {
      displayName: string;
      username: string;
      department: string;
      notes: string;
      disabled: boolean;
    },
  ) => {
    if (!profile || !isMasterAdmin) return;
    await adminUpdateUserProfile(target, updates, profile);
    showToast('success', t.savedSuccess);
    await loadWorkspaceData(profile, isMasterAdmin, lang);
  };

  const handleSendVerification = async () => {
    if (!auth.currentUser) return;
    setSendingVerification(true);
    try {
      await sendEmailVerification(auth.currentUser);
      showToast(
        'success',
        lang === 'bn'
          ? 'যাচাইকরণ ইমেইল পাঠানো হয়েছে। যাচাই করে পেজ রিফ্রেশ করুন।'
          : 'Verification email sent. After verifying, refresh the page.',
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : t.somethingWentWrong);
    } finally {
      setSendingVerification(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#07111F] text-[#94A3B8] flex items-center justify-center">
        <div className="text-sm font-medium">{t.loading}</div>
      </div>
    );
  }

  if (!profile) {
    return (
      <AuthScreen
        lang={lang}
        onChangeLang={handleChangeLang}
        disabledBanner={disabledBanner}
        onClearDisabledBanner={() => setDisabledBanner(false)}
      />
    );
  }

  const pageTitle =
    activePage === 'overview'
      ? t.navOverview
      : activePage === 'expenses' || activePage === 'sheet'
        ? t.navConveyance
        : activePage === 'reports'
          ? t.reportsTitle
          : activePage === 'users'
            ? t.usersTitle
            : t.auditTitle;

  const activeUsersCount = users.filter((u) => !u.disabled).length;

  return (
    <div className="min-h-screen bg-[#07111F] text-[#F1F5F9] print:bg-white print:text-black">
      <Sidebar
        lang={lang}
        onChangeLang={handleChangeLang}
        activePage={activePage}
        onSelectPage={navigateTo}
        user={profile}
        isMasterAdmin={isMasterAdmin}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSignOut={handleSignOut}
      />

      <div className="md:pl-64 print:pl-0 min-h-screen flex flex-col">
        {/* Top Bar — Conveyance Bill primary action */}
        <header className="sticky top-0 z-20 h-16 bg-[#07111F]/95 backdrop-blur border-b border-[#1E3249] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="md:hidden w-10 h-10 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#0D1B2A] shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-lg font-semibold tracking-tight text-[#F1F5F9] truncate">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isMasterAdmin && (
              <a
                href="#users"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('users');
                }}
                className={`md:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activePage === 'users'
                    ? 'bg-[#10B981]/15 text-[#10B981]'
                    : 'bg-[#0D1B2A] border border-[#1E3249] text-[#F1F5F9]'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                {t.navUsers}
              </a>
            )}
            <button
              type="button"
              onClick={handleHeaderNewBill}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              {t.cbNewBill}
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1600px] w-full mx-auto print:p-0 print:m-0 print:max-w-none">
          {unverifiedMasterEmail && (
            <div className="print:hidden mb-5 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-100">
              <div className="flex items-start gap-2.5 min-w-0">
                <MailWarning className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-amber-300">
                    {lang === 'bn'
                      ? 'মাস্টার অ্যাডমিন অ্যাক্সেসের জন্য ইমেইল যাচাই প্রয়োজন'
                      : 'Email verification required for Master Admin access'}
                  </div>
                  <p className="mt-0.5 text-xs text-amber-100/85">
                    {lang === 'bn'
                      ? 'Users মেনু দেখতে আপনার ইমেইল যাচাই করুন অথবা Google দিয়ে (neloypal94@gmail.com) সাইন ইন করুন।'
                      : 'Verify your email or sign in with Google (neloypal94@gmail.com) to unlock the Users menu and User Management.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={sendingVerification}
                onClick={handleSendVerification}
                className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#07111F] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {sendingVerification
                  ? t.loading
                  : lang === 'bn'
                    ? 'যাচাইকরণ ইমেইল পাঠান'
                    : 'Send verification email'}
              </button>
            </div>
          )}

          {activePage === 'overview' && (
            <OverviewView
              lang={lang}
              user={profile}
              entries={unifiedEntries}
              totalActiveUsers={activeUsersCount}
              loading={loadingData}
              onAddRow={handleHeaderNewBill}
              onOpenSpreadsheet={() => navigateTo('expenses')}
            />
          )}

          {(activePage === 'expenses' || activePage === 'sheet') && (
            <ConveyanceBillView
              lang={lang}
              currentUser={profile}
              isMasterAdmin={isMasterAdmin}
              allUsers={users}
              allBills={conveyanceBills}
              sheetRows={sheetRows}
              legacyExpenses={legacyExpenses}
              loading={loadingData}
              onSaveBill={handleSaveConveyanceBill}
              onDeleteBill={handleDeleteConveyanceBill}
              onNotify={showToast}
              newBillSignal={newBillSignal}
            />
          )}

          {activePage === 'reports' && (
            <ReportsView
              lang={lang}
              user={profile}
              entries={unifiedEntries}
              allUsers={users}
            />
          )}

          {activePage === 'users' && isMasterAdmin && (
            <UsersView
              lang={lang}
              currentAdmin={profile}
              users={users}
              onCreateUser={handleCreateUser}
              onUpdateUser={handleUpdateUser}
            />
          )}

          {activePage === 'audit' && isMasterAdmin && (
            <AuditLogView
              lang={lang}
              logs={auditLogs}
              loading={loadingAudit}
              onRefresh={refreshAuditLogs}
            />
          )}
        </main>
      </div>

      {/* Toast feedback */}
      {toast && (
        <div
          role="status"
          className={`print:hidden fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg border flex items-center gap-2.5 text-sm shadow-lg ${
            toast.kind === 'success'
              ? 'bg-[#0D1B2A] border-[#10B981]/50 text-[#F1F5F9]'
              : 'bg-[#0D1B2A] border-red-500/50 text-red-200'
          }`}
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ExpenseManagerApp />
    </ErrorBoundary>
  );
}
