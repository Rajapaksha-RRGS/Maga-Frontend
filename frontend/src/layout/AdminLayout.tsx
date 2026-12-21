/**
 * AdminLayout.tsx
 *
 * Desktop-first layout shell for the admin role.
 *
 * Structure:
 *   - Permanent left sidebar (~180px) on md+ screens, with product name
 *     header and icon nav items. Active route is highlighted.
 *   - Main content area renders nested routes via <Outlet />.
 *   - On mobile: sidebar collapses; a hamburger button in a top bar
 *     toggles it open as an overlay drawer.
 *
 * Styled per design-system.json:
 *   - bg-white sidebar, border-r border-slate-200, no shadows
 *   - Active nav: bg-blue-50 text-blue-700 font-medium
 *   - Inactive nav: text-slate-600 hover:bg-slate-50
 *   - Sentence case nav labels
 */
import { useState, useEffect, useMemo } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useEquipmentPoolMode } from '../features/assignments/hooks/useEquipmentPoolMode';
import magaLogo from '../assets/maga-logo-47321F1221-seeklogo.com.png';
import AdminHeader from './AdminHeader';
import FloatingAiAssistant from '../features/ai/components/FloatingAiAssistant';
import {
  LayoutDashboard,
  Users,
  Wrench,
  Tag,
  UserCog,
  CalendarDays,
  ClipboardList,
  CheckCircle2,
  BarChart3,
  Building2,
  Crown,
  X,
  ChevronDown,
  ChevronLeft,
  HardHat,
  Cog,
  Truck,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  DollarSign,
  Clock,
  LineChart,
} from 'lucide-react';

// ── Nav item definition ────────────────────────────────────────────────────────

interface NavChild {
  label: string;
  to: string;
  icon: React.ReactNode;
}

interface NavItem {
  label: string;
  to?: string;
  icon: React.ReactNode;
  children?: NavChild[];
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard',         to: '/admin',                   icon: <LayoutDashboard size={18} /> },
  { label: 'Employees',         to: '/admin/employees',         icon: <Users size={18} /> },
  { label: 'Business partners', to: '/admin/business-partners', icon: <Building2 size={18} /> },
  { label: 'Equipment',         to: '/admin/equipment',         icon: <Wrench size={18} /> },
  { label: 'Activity codes',    to: '/admin/activity-codes',    icon: <Tag size={18} /> },
  { label: 'Supervisors',       to: '/admin/supervisors',       icon: <UserCog size={18} /> },
  { label: 'Calendar',          to: '/admin/calendar',          icon: <CalendarDays size={18} /> },
  {
    label: 'Assign',
    icon: <ClipboardList size={18} />,
    children: [
      { label: 'Labour assign',    to: '/admin/assignments/labour',    icon: <HardHat size={16} /> },
      { label: 'Operator assign',   to: '/admin/assignments/operator',  icon: <Cog size={16} /> },
      { label: 'Equipment assign',  to: '/admin/assignments/equipment', icon: <Truck size={16} /> },
    ],
  },
  { label: 'Daily Time Entry',  to: '/admin/time-entry',        icon: <Clock size={18} /> },
  { label: 'Approvals',         to: '/admin/approvals',         icon: <CheckCircle2 size={18} /> },
  { label: 'Reports',           to: '/admin/reports',           icon: <BarChart3 size={18} /> },
  { label: 'Price Model',       to: '/admin/price-model',       icon: <DollarSign size={18} /> },
  { label: 'AI Reports',        to: '/admin/ai-reports',        icon: <LineChart size={18} /> },
  { label: 'Settings',          to: '/admin/settings',          icon: <Settings size={18} /> },
];

// ── Sidebar content ────────────────────────────────────────────────────────────

interface SidebarProps {
  tenantName: string | null;
  onNavClick?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

function SidebarContent({ tenantName, onNavClick, isCollapsed = false, onToggleCollapse }: SidebarProps) {
  const { user, resetToGlobalTenant } = useAuth();
  const location = useLocation();
  const [expandedMenus, setExpandedMenus] = useState<Set<string>>(() => {
    // Auto-expand parent if we're on a child route
    const expanded = new Set<string>();
    NAV_ITEMS.forEach((item) => {
      if (item.children) {
        const isChildActive = item.children.some((c) => location.pathname.startsWith(c.to));
        if (isChildActive) expanded.add(item.label);
      }
    });
    return expanded;
  });

  const toggleMenu = (label: string) => {
    setExpandedMenus((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const { isLabourPoolMode, isOperatorPoolMode, isEquipmentPoolMode } = useEquipmentPoolMode();

  const visibleNavItems = useMemo(() => {
    return NAV_ITEMS.map((item) => {
      if (item.label === 'Assign' && item.children) {
        return {
          ...item,
          children: item.children.filter((c) => {
            if (c.to.includes('/labour') && isLabourPoolMode) return false;
            if (c.to.includes('/operator') && isOperatorPoolMode) return false;
            if (c.to.includes('/equipment') && isEquipmentPoolMode) return false;
            return true;
          }),
        };
      }
      return item;
    });
  }, [isLabourPoolMode, isOperatorPoolMode, isEquipmentPoolMode]);

  // Shared class builder for nav links
  const navLinkClass = (isActive: boolean) =>
    [
      'group flex items-center rounded-lg text-sm transition-all min-h-[38px]',
      isCollapsed ? 'justify-center px-0 py-2 w-10 mx-auto' : 'gap-3 px-3 py-2 w-full',
      'focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:outline-none',
      isActive
        ? 'bg-gradient-to-r from-emerald-500/20 via-blue-500/15 to-transparent text-emerald-300 font-semibold border-l-2 border-emerald-400 shadow-sm shadow-emerald-950/20'
        : 'text-slate-300 hover:text-white hover:bg-blue-500/15 font-normal hover:border-l-2 hover:border-blue-400/40',
    ].join(' ');

  const iconClass = (isActive: boolean) =>
    ['flex-shrink-0 transition-colors', isActive ? 'text-emerald-400' : 'text-blue-300/70 group-hover:text-blue-200'].join(' ');

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Product / tenant name header */}
      <div
        className={[
          'h-[56px] flex-shrink-0 flex items-center border-b border-blue-500/15 bg-[#0D2444]/60 transition-all',
          isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3.5',
        ].join(' ')}
      >
        <div
          className="w-8 h-8 rounded-xl bg-white p-1 flex items-center justify-center flex-shrink-0 shadow-md shadow-emerald-950/20 border border-emerald-400/30 cursor-pointer"
          onClick={isCollapsed ? onToggleCollapse : undefined}
          title={isCollapsed ? 'Expand sidebar' : undefined}
        >
          <img
            src={magaLogo}
            alt="MäGA Logo"
            className="w-full h-full object-contain"
          />
        </div>

        {!isCollapsed && (
          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <p className="text-[13px] font-semibold text-white truncate tracking-tight leading-tight">
              {tenantName ?? 'Labour Entry System'}
            </p>
            <span className="inline-flex items-center gap-1 self-start text-[10px] font-semibold text-emerald-400 bg-emerald-950/80 border border-emerald-500/30 px-1.5 py-0.5 rounded-full mt-0.5 leading-none">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              {user?.role === 'super_admin' ? 'Super Admin' : 'Admin'}
            </span>
          </div>
        )}
      </div>

      {/* Nav items */}
      <nav
        className="flex-1 px-2 py-2.5 flex flex-col gap-1 overflow-y-auto scrollbar-none overscroll-contain"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        aria-label="Admin navigation"
      >
        {visibleNavItems.map((item) => {
          // ── Item with children (dropdown) ──
          if (item.children) {
            const isExpanded = expandedMenus.has(item.label);
            const isAnyChildActive = item.children.some((c) => location.pathname.startsWith(c.to));

            return (
              <div key={item.label} className="relative">
                {/* Parent toggle button */}
                <button
                  type="button"
                  title={isCollapsed ? item.label : undefined}
                  onClick={() => {
                    if (isCollapsed && onToggleCollapse) {
                      onToggleCollapse();
                    }
                    toggleMenu(item.label);
                  }}
                  className={[
                    'group flex items-center rounded-lg text-sm transition-all min-h-[38px]',
                    isCollapsed ? 'justify-center px-0 py-2 w-10 mx-auto' : 'gap-3 px-3 py-2 w-full',
                    'focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:outline-none',
                    isAnyChildActive
                      ? 'text-emerald-300 font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-blue-500/15 font-normal',
                  ].join(' ')}
                  aria-expanded={isExpanded}
                >
                  <span className={iconClass(isAnyChildActive)}>{item.icon}</span>
                  {!isCollapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                  {!isCollapsed && (
                    <ChevronDown
                      size={14}
                      className={[
                        'flex-shrink-0 transition-transform duration-200',
                        isExpanded ? 'rotate-180' : '',
                        isAnyChildActive ? 'text-emerald-400' : 'text-slate-500',
                      ].join(' ')}
                    />
                  )}
                </button>

                {/* Children */}
                {!isCollapsed && (
                  <div
                    className={[
                      'overflow-hidden transition-all duration-200',
                      isExpanded ? 'max-h-40 opacity-100 mt-0.5' : 'max-h-0 opacity-0',
                    ].join(' ')}
                  >
                    <div className="ml-3 pl-3 border-l border-blue-500/15 flex flex-col gap-0.5">
                      {item.children.map((child) => (
                        <NavLink
                          key={child.to}
                          to={child.to}
                          onClick={onNavClick}
                          className={({ isActive }) => navLinkClass(isActive)}
                        >
                          {({ isActive }) => (
                            <>
                              <span className={iconClass(isActive)}>{child.icon}</span>
                              <span className="truncate">{child.label}</span>
                            </>
                          )}
                        </NavLink>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          }

          // ── Regular nav link ──
          return (
            <NavLink
              key={item.to}
              to={item.to!}
              end={item.to === '/admin'}
              onClick={onNavClick}
              title={isCollapsed ? item.label : undefined}
              className={({ isActive }) => navLinkClass(isActive)}
            >
              {({ isActive }) => (
                <>
                  <span className={iconClass(isActive)}>{item.icon}</span>
                  {!isCollapsed && <span className="truncate">{item.label}</span>}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* ── Switch to Super Admin Portal (If Super Admin role) ── */}
      {user?.role === 'super_admin' && (
        <div className="p-2 border-t border-amber-500/20 bg-amber-950/20">
          <NavLink
            to="/super-admin"
            onClick={() => resetToGlobalTenant()}
            title={isCollapsed ? 'HQ Super Admin Portal' : undefined}
            className={[
              'flex items-center rounded-lg text-xs font-semibold py-2 transition-all border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 hover:text-white',
              isCollapsed ? 'justify-center px-0 w-10 mx-auto' : 'gap-2.5 px-3 w-full',
            ].join(' ')}
          >
            <Crown size={15} className="text-amber-400 flex-shrink-0" />
            {!isCollapsed && <span className="truncate">HQ Super Admin</span>}
          </NavLink>
        </div>
      )}

      {/* ── Footer toggle button (Desktop only) ── */}
      {onToggleCollapse && (
        <div className="p-2 border-t border-blue-500/15 bg-[#07172B]/60">
          <button
            type="button"
            onClick={onToggleCollapse}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={[
              'w-full flex items-center rounded-lg text-xs text-slate-400 hover:text-white hover:bg-blue-500/20 active:bg-blue-500/30 transition-all py-2',
              isCollapsed ? 'justify-center px-0' : 'justify-between px-3',
            ].join(' ')}
          >
            {!isCollapsed && (
              <span className="font-medium text-slate-300 flex items-center gap-2">
                <PanelLeftClose size={15} className="text-blue-300/70" />
                <span>Collapse sidebar</span>
              </span>
            )}
            {isCollapsed ? (
              <PanelLeftOpen size={18} className="text-emerald-400 hover:scale-110 transition-transform" />
            ) : (
              <ChevronLeft size={15} className="text-slate-400" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}

// ── AdminLayout ────────────────────────────────────────────────────────────────

export default function AdminLayout() {
  const { tenantName, user } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('admin_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('admin_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  // Keyboard shortcut: Ctrl+B or Cmd+B to toggle sidebar collapse
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleCollapse();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="flex h-screen h-[100dvh] overflow-hidden bg-slate-50 dark:bg-obsidian-950 text-slate-900 dark:text-zinc-50 transition-colors print:block print:h-auto print:overflow-visible print:bg-white print:text-slate-900">

      {/* ── Desktop sidebar (fixed full screen height on md+) ────────────────── */}
      <aside
        className={[
          'hidden md:flex md:flex-col h-full bg-gradient-to-b from-[#091D36] via-[#07172B] to-[#051120] dark:from-[#121215] dark:via-[#0D0D10] dark:to-[#09090B] border-r border-blue-500/20 dark:border-obsidian-700 shadow-xl flex-shrink-0 text-slate-100 z-20 select-none transition-all duration-300 ease-in-out overscroll-contain print:hidden',
          isCollapsed ? 'md:w-[68px]' : 'md:w-[210px]',
        ].join(' ')}
        aria-label="Admin sidebar"
      >
        <SidebarContent
          tenantName={tenantName}
          isCollapsed={isCollapsed}
          onToggleCollapse={toggleCollapse}
        />
      </aside>

      {/* ── Mobile overlay drawer ───────────────────────────────────────────── */}
      {/* Backdrop */}
      {drawerOpen && (
        <div
          className="fixed inset-0 bg-[#030914]/80 backdrop-blur-sm z-30 md:hidden transition-opacity duration-200"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* Drawer panel */}
      <aside
        className={[
          'fixed inset-y-0 left-0 h-full w-[240px] max-w-[85vw] bg-gradient-to-b from-[#091D36] via-[#07172B] to-[#051120] border-r border-blue-500/20 shadow-2xl z-40 flex flex-col text-slate-100',
          'transform transition-transform duration-200 ease-in-out md:hidden',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
        aria-label="Admin navigation drawer"
        aria-hidden={!drawerOpen}
      >
        {/* Drawer close button */}
        <div className="flex justify-end px-3 pt-3">
          <button
            id="admin-drawer-close"
            onClick={() => setDrawerOpen(false)}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-blue-200/70 hover:text-white hover:bg-blue-500/20 active:bg-blue-500/30 transition-colors focus-visible:ring-2 focus-visible:ring-emerald-400"
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto scrollbar-none" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          <SidebarContent
            tenantName={tenantName}
            onNavClick={() => setDrawerOpen(false)}
          />
        </div>
      </aside>

      {/* ── Main area (Only this area scrolls) ──────────────────────────────── */}
      <div className="flex flex-col flex-1 h-full min-w-0 overflow-hidden print:block print:h-auto print:overflow-visible">

        {/* Standard top header bar (Context, Notifications, User profile) */}
        <div className="print:hidden">
          <AdminHeader onOpenMobileNav={() => setDrawerOpen(true)} />
        </div>

        {/* Page content from nested routes (keyed by tenantId so Super Admin site switch cleanly resets all page state) */}
        <main className="flex-1 h-full min-h-0 overflow-y-auto focus:outline-none flex flex-col overscroll-contain print:block print:h-auto print:overflow-visible">
          <div key={user?.tenantId || 'default'} className="contents">
            <Outlet />
          </div>
        </main>
      </div>

      {/* ── Draggable Floating AI Assistant Orb ─────────────────────────────── */}
      <FloatingAiAssistant theme="admin" />
    </div>
  );
}
