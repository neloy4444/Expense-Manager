import {
  BarChart3,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { TRANSLATIONS } from '../shared/i18n';
import type { ActivePage, Language, UserProfile } from '../shared/types';

interface SidebarProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  activePage: ActivePage;
  onSelectPage: (page: ActivePage) => void;
  user: UserProfile;
  isMasterAdmin: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSignOut: () => void;
}

export function Sidebar({
  lang,
  onChangeLang,
  activePage,
  onSelectPage,
  user,
  isMasterAdmin,
  mobileOpen,
  onCloseMobile,
  onSignOut,
}: SidebarProps) {
  const t = TRANSLATIONS[lang];

  const navItems: { id: ActivePage; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'overview', label: t.navOverview, icon: LayoutDashboard },
    { id: 'expenses', label: t.navConveyance, icon: FileSpreadsheet },
    { id: 'reports', label: t.navReports, icon: BarChart3 },
  ];

  if (isMasterAdmin) {
    navItems.push(
      { id: 'users', label: t.navUsers, icon: Users },
      { id: 'audit', label: t.navAudit, icon: History },
    );
  }

  const handleNav = (id: ActivePage) => {
    onSelectPage(id);
    onCloseMobile();
  };

  const content = (
    <div className="h-full flex flex-col bg-[#0D1B2A] border-r border-[#1E3249] w-64">
      {/* Brand Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#1E3249] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#10B981]/15 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 text-[#10B981]" />
          </div>
          <span className="text-base font-semibold tracking-tight text-[#F1F5F9] whitespace-nowrap truncate">
            {t.appName}
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="md:hidden w-9 h-9 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav aria-label="Main navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active =
            activePage === item.id || (item.id === 'expenses' && activePage === 'sheet');
          return (
            <a
              key={item.id}
              href={`#${item.id}`}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                handleNav(item.id);
              }}
              className={`w-full h-11 px-3.5 rounded-lg flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#10B981]/12 text-[#10B981]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#122336]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </a>
          );
        })}
      </nav>

      {/* Bottom Profile & Language */}
      <div className="p-4 border-t border-[#1E3249] space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium text-[#F1F5F9] truncate">{user.displayName}</div>
            <div className="text-xs text-[#7C8FA6] truncate">
              {user.role === 'admin' ? t.roleAdmin : t.roleUser} · @{user.username}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#07111F] border border-[#1E3249]">
            <button
              type="button"
              onClick={() => onChangeLang('en')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                lang === 'en'
                  ? 'bg-[#10B981] text-[#04130E]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => onChangeLang('bn')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                lang === 'bn'
                  ? 'bg-[#10B981] text-[#04130E]'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              বাংলা
            </button>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {t.signOut}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden md:block print:hidden fixed inset-y-0 left-0 z-30 w-64">{content}</aside>
      {mobileOpen && (
        <div className="md:hidden print:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/65"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
