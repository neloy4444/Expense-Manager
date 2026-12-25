import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID } from '../lib/firebase';
import { TRANSLATIONS } from '../shared/i18n';
import type { Language, UserProfile } from '../shared/types';
import { LIMITS, normalizeUsername } from '../shared/validation';

interface UsersViewProps {
  lang: Language;
  currentAdmin: UserProfile;
  users: UserProfile[];
  onCreateUser: (input: {
    displayName: string;
    username: string;
    email: string;
    password: string;
    department?: string;
    notes?: string;
  }) => Promise<void>;
  onUpdateUser: (
    target: UserProfile,
    updates: {
      displayName: string;
      username: string;
      department: string;
      notes: string;
      disabled: boolean;
    },
  ) => Promise<void>;
}

export function UsersView({
  lang,
  currentAdmin,
  users,
  onCreateUser,
  onUpdateUser,
}: UsersViewProps) {
  const t = TRANSLATIONS[lang];
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserProfile | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [department, setDepartment] = useState('');
  const [notes, setNotes] = useState('');
  const [disabled, setDisabled] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [emailProviderDisabled, setEmailProviderDisabled] = useState(false);
  const [saving, setSaving] = useState(false);

  const counts = useMemo(() => {
    const active = users.filter((u) => !u.disabled).length;
    return { total: users.length, active, inactive: users.length - active };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'active' && u.disabled) return false;
      if (statusFilter === 'inactive' && !u.disabled) return false;
      if (q) {
        const hay = `${u.displayName} ${u.username} ${u.email} ${u.department ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [users, search, statusFilter]);

  const resetModal = () => {
    setDisplayName('');
    setUsername('');
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setDepartment('');
    setNotes('');
    setDisabled(false);
    setError(null);
    setEmailProviderDisabled(false);
  };

  const openCreate = () => {
    setEditing(null);
    resetModal();
    setModalOpen(true);
  };

  const openEdit = (target: UserProfile) => {
    setEditing(target);
    setDisplayName(target.displayName);
    setUsername(target.username);
    setEmail(target.email);
    setPassword('');
    setShowPassword(false);
    setDepartment(target.department ?? '');
    setNotes(target.notes ?? '');
    setDisabled(target.disabled);
    setError(null);
    setEmailProviderDisabled(false);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setPassword('');
    setShowPassword(false);
  };

  const deriveUsernameFromEmail = (rawEmail: string): string => {
    const localPart = rawEmail.split('@')[0] ?? '';
    const cleaned = normalizeUsername(localPart);
    return cleaned.length >= 3 ? cleaned : `user_${cleaned}`.slice(0, LIMITS.usernameMax);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setEmailProviderDisabled(false);
    setSaving(true);

    try {
      if (editing) {
        await onUpdateUser(editing, {
          displayName,
          username,
          department,
          notes,
          disabled,
        });
      } else {
        const cleanEmail = email.trim().toLowerCase();
        const cleanUname = username.trim()
          ? normalizeUsername(username)
          : deriveUsernameFromEmail(cleanEmail);

        await onCreateUser({
          displayName,
          username: cleanUname,
          email: cleanEmail,
          password,
          department,
          notes,
        });
      }
      closeModal();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/operation-not-allowed') {
        setEmailProviderDisabled(true);
        setError(t.emailAuthNotEnabledTitle);
      } else if (code === 'auth/email-already-in-use') {
        setError(
          lang === 'bn'
            ? 'এই ইমেইল দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট আছে।'
            : 'An account with this email already exists.',
        );
      } else {
        setError(err instanceof Error ? err.message : t.somethingWentWrong);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggleStatus = async (target: UserProfile) => {
    if (target.uid === currentAdmin.uid || target.role === 'admin') return;
    setBusyUid(target.uid);
    try {
      await onUpdateUser(target, {
        displayName: target.displayName,
        username: target.username,
        department: target.department ?? '',
        notes: target.notes ?? '',
        disabled: !target.disabled,
      });
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-[#94A3B8]">{t.usersSubtitle}</p>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-[#7C8FA6]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
            <span>{t.masterAdminOnlyNote}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          {t.addUser}
        </button>
      </div>

      {/* 3-column summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">{t.totalUsersLabel}</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {counts.total}
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">{t.statusActive}</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#10B981]">
            {counts.active}
          </div>
        </div>
        <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4">
          <div className="text-xs font-medium text-[#94A3B8]">{t.inactiveUsersLabel}</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#F1F5F9]">
            {counts.inactive}
          </div>
        </div>
      </div>

      {/* Search & Status Filter */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px] relative">
          <Search className="w-4 h-4 text-[#7C8FA6] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={lang === 'bn' ? 'নাম, ইমেইল বা ইউজারনেম খুঁজুন...' : 'Search name, email, or username...'}
            className="w-full h-10 pl-10 pr-3 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
          />
        </div>
        <div className="inline-flex items-center p-1 rounded-lg bg-[#07111F] border border-[#1E3249]">
          {(['all', 'active', 'inactive'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-[#122336] text-[#F1F5F9]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {status === 'all'
                ? t.filterAllUsers
                : status === 'active'
                  ? t.statusActive
                  : t.statusDisabled}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <div className="rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
        {filteredUsers.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h3 className="text-base font-medium text-[#F1F5F9]">
              {users.length === 0 ? t.noUsersTitle : t.noMatchesTitle}
            </h3>
            <p className="mt-1 text-sm text-[#7C8FA6]">
              {users.length === 0 ? t.noUsersBody : t.noMatchesBody}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E3249] text-xs font-medium text-[#7C8FA6]">
                  <th className="py-3 px-5">{t.fullNameLabel}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.usernameLabel}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.roleCol}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.statusCol}</th>
                  <th className="py-3 px-5 text-right whitespace-nowrap">{t.actionsCol}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3249]/70 text-sm">
                {filteredUsers.map((u) => {
                  const isSelf = u.uid === currentAdmin.uid;
                  const isProtectedAdmin = isSelf || u.role === 'admin';
                  return (
                    <tr key={u.uid} className="hover:bg-[#122336]/70 transition-colors">
                      <td className="py-3 px-5">
                        <div className="text-[#F1F5F9] font-medium">{u.displayName}</div>
                        <div className="text-xs text-[#7C8FA6]">
                          {u.email}
                          {u.department ? ` · ${u.department}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#94A3B8] whitespace-nowrap">
                        @{u.username}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#94A3B8] whitespace-nowrap">
                        {u.role === 'admin' ? t.roleAdmin : t.roleUser}
                      </td>
                      <td
                        className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${
                          u.disabled ? 'text-red-400' : 'text-[#10B981]'
                        }`}
                      >
                        {u.disabled ? t.statusDisabled : t.statusActive}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#162B42] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            {lang === 'bn' ? 'সম্পাদনা' : 'Edit'}
                          </button>
                          {!isProtectedAdmin && (
                            <button
                              type="button"
                              disabled={busyUid === u.uid}
                              onClick={() => handleQuickToggleStatus(u)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                                u.disabled
                                  ? 'text-[#10B981] hover:bg-[#10B981]/10'
                                  : 'text-red-400 hover:bg-red-500/10'
                              }`}
                            >
                              {u.disabled ? (
                                <>
                                  <UserCheck className="w-3.5 h-3.5" />
                                  {t.activateUser}
                                </>
                              ) : (
                                <>
                                  <UserMinus className="w-3.5 h-3.5" />
                                  {t.deactivateUser}
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit User Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl bg-[#0D1B2A] border border-[#1E3249] overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E3249]">
              <h2 className="text-lg font-semibold text-[#F1F5F9]">
                {editing ? t.editUser : t.addUser}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {emailProviderDisabled && (
                <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-100 space-y-1.5">
                  <div className="font-semibold text-amber-300">{t.emailAuthNotEnabledTitle}</div>
                  <p>{t.emailAuthNotEnabledBody}</p>
                  <a
                    href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#10B981] font-medium hover:underline"
                  >
                    {t.openConsoleLink}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              {error && !emailProviderDisabled && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-sm text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                    {t.fullNameLabel}
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.displayNameMax}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t.fullNamePlaceholder}
                    className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                    {editing ? t.usernameLabel : `${t.usernameLabel} (optional)`}
                  </label>
                  <input
                    type="text"
                    maxLength={LIMITS.usernameMax}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t.usernamePlaceholder}
                    className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                    required={Boolean(editing)}
                  />
                </div>
              </div>

              {!editing && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                        {t.emailLabel}
                      </label>
                      <input
                        type="email"
                        maxLength={LIMITS.emailMax}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="user@company.com"
                        className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                        {t.passwordLabel}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          minLength={8}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={t.passwordPlaceholder}
                          className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label="Toggle password visibility"
                          className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#7C8FA6] hover:text-[#F1F5F9] cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#7C8FA6]">{t.passwordNeverStoredNote}</p>
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  {t.departmentLabel}
                </label>
                <input
                  type="text"
                  maxLength={LIMITS.departmentMax}
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder={t.departmentPlaceholder}
                  className="w-full h-11 px-3.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  {t.notesLabel}
                </label>
                <textarea
                  rows={2}
                  maxLength={LIMITS.userNotesMax}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#07111F] border border-[#1E3249] text-sm text-[#F1F5F9] focus:outline-none focus:border-[#10B981] resize-none"
                />
              </div>

              {editing && editing.uid !== currentAdmin.uid && editing.role !== 'admin' && (
                <label className="flex items-center gap-2.5 text-sm text-[#94A3B8] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={disabled}
                    onChange={(e) => setDisabled(e.target.checked)}
                    className="w-4 h-4 accent-red-500 rounded"
                  />
                  <span>{t.statusDisabled}</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#1E3249]">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04130E] text-sm font-semibold cursor-pointer"
                >
                  {saving ? t.saving : t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
