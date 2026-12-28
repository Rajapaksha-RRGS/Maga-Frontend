/**
 * SAProjectsPage.tsx — Super Admin: Projects & Site Master Portal
 *
 * Dedicated portal for Super Admins to manage construction sites (MF_P_Project),
 * project managers, enterprise units, locations, and operational parameters.
 *
 * Features:
 * - Executive KPI stat cards (Total Sites, Active Projects, Cross-Project Workforce, Machinery Deployed)
 * - Real-time multi-field search and division/status filters
 * - Vertically scrollable table with sticky headers
 * - Comprehensive Project Registration & Edit Modal (NO CSV bulk upload per user requirements)
 * - Optional Site Admin user creation with 1-click clipboard credential copy banner
 * - In-place Site Admin password reset
 */

import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Plus,
  Search,
  RefreshCw,
  Edit,
  Key,
  CheckCircle2,
  Copy,
  X,
  AlertCircle,
  HardHat,
  Users,
  Wrench,
  FileText,
  MapPin,
  Phone,
  Mail,
  Briefcase,
  Check,
  Clock,
  AlertTriangle,
  Shield,
  Layers,
  ExternalLink,
} from 'lucide-react';
import { api } from '../../config/api';
import { toast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Select from '../../components/Select';
import ConfirmDialog from '../../components/ConfirmDialog';

// ── Types ───────────────────────────────────────────────────────────────────

export interface CorporateProjectItem {
  id: string;
  projectCode: string;
  projectName: string;
  subdomain: string;
  description?: string;
  searchKey?: string;
  projectManager?: string;
  addressCode?: string;
  enterpriseUnit?: string;
  currency?: string;
  addressLine1?: string;
  addressLine2?: string;
  phone?: string;
  fax?: string;
  email?: string;
  status: 'active' | 'on_hold' | 'completed' | 'suspended';
  createdAt: string;
  userCount: number;
  employeeCount: number;
  equipmentCount: number;
  dailySheetCount: number;
  primaryAdmin?: {
    id: string;
    username: string;
    fullName: string;
    status: string;
  } | null;
}

const ENTERPRISE_UNITS = [
  'Highways & Expressways',
  'Bridges & Flyovers',
  'Building Construction',
  'Water Supply & Drainage',
  'Marine & Coastal Infrastructure',
  'Civil Infrastructure',
  'Industrial Engineering',
  'Special Projects',
];

export default function SAProjectsPage() {
  const navigate = useNavigate();
  const { switchActiveSite } = useAuth();
  const [projects, setProjects] = useState<CorporateProjectItem[]>([]); // deta base eken gena project methana save kara gannawa arry ekak haraha 
  const [search, setSearch] = useState(''); // search input eka 
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'on_hold' | 'completed' | 'suspended'>('all'); // status filter eka 
  const [unitFilter, setUnitFilter] = useState<string>('all'); // unit filter eka
  const [error, setError] = useState<string | null>(null); // error state eka

  // Temporary password banner state (after creating project with admin or resetting admin password)
  const [tempPasswordResult, setTempPasswordResult] = useState<{
    name: string;
    username?: string;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<CorporateProjectItem | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [resettingAdminProject, setResettingAdminProject] = useState<CorporateProjectItem | null>(null);
  const [isResettingAdmin, setIsResettingAdmin] = useState(false);

  // Form Fields
  const [formCode, setFormCode] = useState('');
  const [formSubdomain, setFormSubdomain] = useState('');
  const [formName, setFormName] = useState('');
  const [formSearchKey, setFormSearchKey] = useState('');
  const [formEnterpriseUnit, setFormEnterpriseUnit] = useState('');
  const [formProjectManager, setFormProjectManager] = useState('');
  const [formAddressCode, setFormAddressCode] = useState('');
  const [formAddressLine1, setFormAddressLine1] = useState('');
  const [formAddressLine2, setFormAddressLine2] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formStatus, setFormStatus] = useState<'active' | 'on_hold' | 'completed' | 'suspended'>('active');
  const [formDescription, setFormDescription] = useState('');

  // Optional Site Admin fields for new project registration
  const [createAdminAccount, setCreateAdminAccount] = useState(true);
  const [formAdminFullName, setFormAdminFullName] = useState('');
  const [formAdminUsername, setFormAdminUsername] = useState('');
  const [formAdminPassword, setFormAdminPassword] = useState('');

  const fetchProjects = async () => { // API eken data gena function eka 
    setIsLoading(true); // data enakan loading state eka true wenawa
    setError(null);
    try {
      const res = await api.get('/corporate/projects');
      setProjects(res.data?.items ?? []); // [] eka dala thiyenne API eken data na enakan array eka empty thiyan inna kiyala
    } catch (err: any) {
      setError(err.message || 'Failed to fetch corporate project master data.');
    } finally {
      setIsLoading(false); // data awama loading state eka false wenawa 
    }
  };

  useEffect(() => { // first time page load wanakot data load karagannawa 
    fetchProjects();
  }, []);// [] eka dala thiyenne first time page load wanakot data load karagannawa kiyala dewani wathawata function eka call wen naha 

  // Filtered projects
  const filtered = useMemo(() => {
    return projects.filter((p) => {
      const searchItem = search.toLowerCase().trim();
      const matchSearch = !searchItem || p.projectCode.toLowerCase().includes(searchItem) || p.projectName.toLowerCase().includes(searchItem) ||
        (p.subdomain && p.subdomain.toLowerCase().includes(searchItem)) ||
        (p.projectManager && p.projectManager.toLowerCase().includes(searchItem)) ||
        (p.enterpriseUnit && p.enterpriseUnit.toLowerCase().includes(searchItem)) ||
        (p.searchKey && p.searchKey.toLowerCase().includes(searchItem)) ||
        (p.addressLine1 && p.addressLine1.toLowerCase().includes(searchItem)) ||
        (p.addressLine2 && p.addressLine2.toLowerCase().includes(searchItem));// 

      const matchStatus = statusFilter === 'all' || p.status === statusFilter; // methana mtch status eka all 
      const matchUnit = unitFilter === 'all' || (p.enterpriseUnit ? p.enterpriseUnit.toLowerCase() === unitFilter.toLowerCase() : unitFilter === 'none');

      return matchSearch && matchStatus && matchUnit; // search, status, unit filter eka 3 ekena match wena projects tikak thiyan ena function eka  
    });
  }, [projects, search, statusFilter, unitFilter]);

  // Aggregate stats
  const totalProjectsCount = projects.length;
  const activeProjectsCount = projects.filter((project) => project.status === 'active').length; // project wla active projects count eka 
  const totalWorkforce = projects.reduce((acc, p) => acc + (p.employeeCount || 0), 0); // project wla total workforce count eka 
  const totalEquipment = projects.reduce((acc, p) => acc + (p.equipmentCount || 0), 0);// project wla total equipment count eka 

  // Modal open handlers
  const openAddModal = () => {
    setEditingProject(null);
    setFormCode('');
    setFormSubdomain('');
    setFormName('');
    setFormSearchKey('');
    setFormEnterpriseUnit('');
    setFormProjectManager('');
    setFormAddressCode('');
    setFormAddressLine1('');
    setFormAddressLine2('');
    setFormPhone('');
    setFormEmail('');
    setFormStatus('active');
    setFormDescription('');
    setCreateAdminAccount(false); // Default to false (optional)
    setFormAdminFullName('');
    setFormAdminUsername('');
    setFormAdminPassword('');
    setFormError('');
    setIsModalOpen(true);
  };

  const openEditModal = (p: CorporateProjectItem) => {
    setEditingProject(p);
    setFormCode(p.projectCode);
    setFormSubdomain(p.subdomain);
    setFormName(p.projectName);
    setFormSearchKey(p.searchKey || '');
    setFormEnterpriseUnit(p.enterpriseUnit || '');
    setFormProjectManager(p.projectManager || '');
    setFormAddressCode(p.addressCode || '');
    setFormAddressLine1(p.addressLine1 || '');
    setFormAddressLine2(p.addressLine2 || '');
    setFormPhone(p.phone || '');
    setFormEmail(p.email || '');
    setFormStatus(p.status || 'active');
    setFormDescription(p.description || '');

    if (p.primaryAdmin) {
      setCreateAdminAccount(true);
      setFormAdminFullName(p.primaryAdmin.fullName);
      setFormAdminUsername(p.primaryAdmin.username);
      setFormAdminPassword('');
    } else {
      setCreateAdminAccount(false);
      setFormAdminFullName(`Site Admin ${p.projectCode}`);
      setFormAdminUsername(`admin_${p.projectCode.toLowerCase().replace(/[^a-z0-9_-]/g, '')}`);
      setFormAdminPassword('');
    }

    setFormError('');
    setIsModalOpen(true);
  };

  // Auto-sync subdomain and admin username when typing project code (in Add mode)
  const handleCodeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.toUpperCase();
    setFormCode(val);
    if (!editingProject) {
      const cleanSub = val.toLowerCase().replace(/[^a-z0-9_-]/g, '');
      setFormSubdomain(cleanSub);
      if (!formAdminUsername || formAdminUsername.startsWith('admin')) {
        setFormAdminUsername(cleanSub ? `admin_${cleanSub}` : '');
      }
      if (!formAdminFullName || formAdminFullName.includes('Site Admin')) {
        setFormAdminFullName(val ? `Site Admin ${val}` : '');
      }
    }
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCode.trim() || !formName.trim()) {
      setFormError('Project Code (M-Code) and Project Name are required.');
      return;
    }

    if (createAdminAccount) {
      if (!formAdminFullName.trim() || !formAdminUsername.trim()) {
        setFormError('Admin Full Name and Admin Username are required when assigning a site administrator.');
        return;
      }
    }

    setIsSubmitting(true);
    setFormError('');

    try {
      if (editingProject) {
        // Update Project
        const payload = {
          projectName: formName.trim(),
          description: formDescription.trim() || undefined,
          searchKey: formSearchKey.trim() || undefined,
          projectManager: formProjectManager.trim() || undefined,
          addressCode: formAddressCode.trim() || undefined,
          enterpriseUnit: formEnterpriseUnit.trim() || undefined,
          addressLine1: formAddressLine1.trim() || undefined,
          addressLine2: formAddressLine2.trim() || undefined,
          phone: formPhone.trim() || undefined,
          email: formEmail.trim() || undefined,
          status: formStatus,
          ...(createAdminAccount && formAdminFullName.trim() && formAdminUsername.trim()
            ? {
                adminFullName: formAdminFullName.trim(),
                adminUsername: formAdminUsername.trim(),
                adminPassword: formAdminPassword.trim() || undefined,
              }
            : {}),
        };

        const res = await api.put(`/corporate/projects/${editingProject.id}`, payload);
        if (res.data?.project) {
          setProjects((prev) =>
            prev.map((item) => (item.id === editingProject.id ? res.data.project : item)),
          );

          if (res.data.tempPassword) {
            setTempPasswordResult({
              name: res.data.project.projectName,
              username: res.data.project.primaryAdmin?.username,
              password: res.data.tempPassword,
            });
          }
        }
        toast.success(`Project ${formName.trim()} updated.`, { title: 'Updated' });
        setIsModalOpen(false);
      } else {
        // Register New Project
        const payload = {
          projectCode: formCode.trim().toUpperCase(),
          projectName: formName.trim(),
          subdomain: (formSubdomain.trim() || formCode.trim()).toLowerCase(),
          description: formDescription.trim() || undefined,
          searchKey: formSearchKey.trim() || undefined,
          projectManager: formProjectManager.trim() || undefined,
          addressCode: formAddressCode.trim() || undefined,
          enterpriseUnit: formEnterpriseUnit.trim() || undefined,
          addressLine1: formAddressLine1.trim() || undefined,
          addressLine2: formAddressLine2.trim() || undefined,
          phone: formPhone.trim() || undefined,
          email: formEmail.trim() || undefined,
          status: formStatus,
          ...(createAdminAccount
            ? {
                adminFullName: formAdminFullName.trim(),
                adminUsername: formAdminUsername.trim(),
                adminPassword: formAdminPassword.trim() || undefined,
              }
            : {}),
        };

        const res = await api.post('/corporate/projects', payload);
        if (res.data?.project) {
          setProjects((prev) => [res.data.project, ...prev]);

          if (res.data.tempPassword) {
            setTempPasswordResult({
              name: res.data.project.projectName,
              username: res.data.project.primaryAdmin?.username,
              password: res.data.tempPassword,
            });
          }
        }
        toast.success(`Project ${formName.trim()} registered.`, { title: 'Registered' });
        setIsModalOpen(false);
      }
    } catch (err: any) {
      const msg = err.message || 'Operation failed. Please try again.';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (
    project: CorporateProjectItem,
    newStatus: 'active' | 'on_hold' | 'completed' | 'suspended',
  ) => {
    setError(null);
    try {
      const res = await api.patch(`/corporate/projects/${project.id}/status`, { status: newStatus });
      if (res.data?.project) {
        setProjects((prev) =>
          prev.map((p) => (p.id === project.id ? { ...p, status: newStatus } : p)),
        );
      }
      toast.info(`${project.projectName} status set to ${newStatus.replace('_', ' ')}.`, { title: 'Status Updated' });
    } catch (err: any) {
      const msg = err.message || 'Failed to update project status';
      setError(msg);
      toast.error(msg);
    }
  };

  const handleResetAdminPassword = (project: CorporateProjectItem) => {
    setResettingAdminProject(project);
  };

  const handleConfirmResetAdminPassword = async () => {
    if (!resettingAdminProject) return;
    setIsResettingAdmin(true);
    setError(null);
    try {
      const res = await api.post(`/corporate/projects/${resettingAdminProject.id}/reset-admin-password`);
      if (res.data?.tempPassword) {
        setTempPasswordResult({
          name: `${resettingAdminProject.projectName} (${res.data.adminName || 'Admin'})`,
          username: res.data.adminUsername,
          password: res.data.tempPassword,
        });
      }
      toast.success(`Admin password reset for ${resettingAdminProject.projectName}.`, { title: 'Password Reset' });
      setResettingAdminProject(null);
    } catch (err: any) {
      const msg = err.message || 'Failed to reset admin password';
      setError(msg);
      toast.error(msg);
    } finally {
      setIsResettingAdmin(false);
    }
  };

  const handleCopyPassword = async () => {
    if (tempPasswordResult) {
      await navigator.clipboard.writeText(tempPasswordResult.password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    // Match the fluid full-width flex layout used across other Super Admin pages so resizing never clips or leaves fixed dead space
    <div className="w-full min-w-0 px-4 md:px-6 py-5 flex flex-col gap-5 min-h-0 text-slate-800 dark:text-zinc-100">
      <PageHeader
        title="Project Master Directory"
        badge={`${totalProjectsCount} Sites`}
        subtitle="Central operational management of construction sites, enterprise units, project managers, and site admins."
        breadcrumbs={[{ label: 'Super Admin' }, { label: 'Projects & Admins' }]}
        actions={
          <>
            <Button
              variant="royal-outline"
              icon={<RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />}
              disabled={isLoading}
              onClick={fetchProjects}
              title="Refresh list"
            >
              Refresh
            </Button>
            <Button
              variant="royal"
              icon={<Plus size={15} />}
              onClick={openAddModal}
            >
              Register Project
            </Button>
          </>
        }
      />

      {/* ── Temporary Password Notification Banner ──────────────────── */}
      {tempPasswordResult && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-300 dark:border-emerald-500/40 rounded-xl px-4 py-3 shadow-sm animate-fade-in">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <CheckCircle2 size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                Site Admin Credentials for <span className="font-bold underline">{tempPasswordResult.name}</span>:
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                {tempPasswordResult.username && (
                  <span className="text-xs font-mono text-slate-700 dark:text-zinc-200 bg-white dark:bg-obsidian-900 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-500/30">
                    Username: <strong>{tempPasswordResult.username}</strong>
                  </span>
                )}
                <span className="text-xs font-mono text-emerald-900 dark:text-emerald-200 bg-white dark:bg-obsidian-900 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-500/40 font-bold">
                  Password: <strong>{tempPasswordResult.password}</strong>
                </span>
                <span className="text-[11px] text-emerald-700 dark:text-emerald-400 italic">
                  (Please copy and securely deliver this temporary password to the site engineer)
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              onClick={handleCopyPassword}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors shadow-sm cursor-pointer"
            >
              {copied ? (
                <>
                  <Check size={14} />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy size={14} />
                  <span>Copy Password</span>
                </>
              )}
            </button>
            <button
              onClick={() => setTempPasswordResult(null)}
              className="text-xs text-emerald-700 dark:text-emerald-400 hover:text-emerald-900 px-1 py-1 hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* ── Stats Metric Cards ───────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 w-full min-w-0">
        {/* Total Sites */}
        <div className="bg-white dark:bg-obsidian-900 rounded-xl p-4 border border-slate-200 dark:border-obsidian-700 shadow-sm flex items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-lg bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-400 shrink-0">
            <Building2 size={20} />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold text-slate-900 dark:text-zinc-50">{totalProjectsCount}</div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium truncate">Total Registered Sites</div>
          </div>
        </div>

        {/* Active Sites */}
        <div className="bg-white dark:bg-obsidian-900 rounded-xl p-4 border border-slate-200 dark:border-obsidian-700 shadow-sm flex items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 shrink-0">
            <CheckCircle2 size={20} />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400">{activeProjectsCount}</div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium truncate">Active Operations</div>
          </div>
        </div>

        {/* Allocated Workforce */}
        <div className="bg-white dark:bg-obsidian-900 rounded-xl p-4 border border-slate-200 dark:border-obsidian-700 shadow-sm flex items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 shrink-0">
            <Users size={20} />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold text-slate-900 dark:text-zinc-50">{totalWorkforce}</div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium truncate">Workforce Allocated</div>
          </div>
        </div>

        {/* Machinery Deployed */}
        <div className="bg-white dark:bg-obsidian-900 rounded-xl p-4 border border-slate-200 dark:border-obsidian-700 shadow-sm flex items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 shrink-0">
            <Wrench size={20} />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-bold text-slate-900 dark:text-zinc-50">{totalEquipment}</div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium truncate">Machinery Deployed</div>
          </div>
        </div>
      </div>

      {/* ── Search & Filter Controls ─────────────────────────────────── */}
      <div className="w-full min-w-0 bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 p-4 shadow-sm flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="relative flex-1 min-w-0 lg:max-w-md">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-400" />
          <input
            type="text"
            aria-label="Search projects"
            placeholder="Search by code (e.g. 530), name, project manager, or division…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 min-h-[44px] text-sm border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:border-transparent"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 min-w-0">
          {/* Enterprise Unit Filter */}
          <Select
            aria-label="Filter by division or enterprise unit"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
          >
            <option value="all">All Divisions / Units</option>
            {ENTERPRISE_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
            <option value="none">Unassigned Unit</option>
          </Select>

          {/* Status Tabs */}
          <div className="flex flex-wrap sm:inline-flex rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-50 dark:bg-obsidian-850 p-1 text-xs max-w-full">
            {(['all', 'active', 'on_hold', 'completed', 'suspended'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`px-2.5 py-1 rounded-md capitalize transition-colors font-medium cursor-pointer whitespace-nowrap ${
                  statusFilter === s
                    ? 'bg-white dark:bg-obsidian-900 text-violet-800 dark:text-violet-300 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-50'
                }`}
              >
                {s.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Error Banner ────────────────────────────────────────────── */}
      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-xl text-xs text-red-700 dark:text-red-400 flex items-center gap-2">
          <AlertCircle size={15} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* ── Scrollable Projects Table ────────────────────────────────── */}
      <div className="w-full min-w-0 bg-white dark:bg-obsidian-900 rounded-xl border border-slate-200 dark:border-obsidian-700 shadow-sm overflow-hidden">
        <div className="w-full overflow-x-auto overflow-y-auto min-h-[240px] max-h-[calc(100vh-340px)]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-obsidian-800/95 backdrop-blur-sm border-b border-slate-200 dark:border-obsidian-700 text-[11px] font-bold text-slate-600 dark:text-zinc-300 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">Site Code</th>
                <th className="px-4 py-3 whitespace-nowrap">Project Title & Description</th>
                <th className="px-4 py-3 whitespace-nowrap">Manager & Unit</th>
                <th className="px-4 py-3 whitespace-nowrap">Location & Address</th>
                <th className="px-4 py-3 whitespace-nowrap">Resources</th>
                <th className="px-4 py-3 whitespace-nowrap">Status</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-obsidian-700 text-slate-700 dark:text-zinc-200">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400 dark:text-zinc-400">
                    <div className="flex flex-col items-center gap-2">
                      <RefreshCw size={20} className="animate-spin text-violet-600 dark:text-violet-400" />
                      <span>Loading project master records…</span>
                    </div>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400 dark:text-zinc-400">
                    <Building2 size={32} className="mx-auto mb-2 text-slate-300 dark:text-zinc-600" />
                    <p className="font-medium text-slate-600 dark:text-zinc-300">No projects found</p>
                    <p className="text-[11px] mt-0.5">
                      {search || statusFilter !== 'all' || unitFilter !== 'all'
                        ? 'Try adjusting your filters or search query.'
                        : 'Click "Register Project" above to onboard your first construction site.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map((proj) => (
                  <tr key={proj.id} className="hover:bg-violet-50/30 dark:hover:bg-violet-500/15 transition-colors">
                    {/* Code & Subdomain */}
                    <td className="px-4 py-3.5 font-mono">
                      <div className="font-bold text-violet-800 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/30 px-2.5 py-1 rounded-md inline-block">
                        {proj.projectCode}
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-zinc-400 font-mono mt-0.5">
                        :{proj.subdomain}
                      </div>
                    </td>

                    {/* Name & Description */}
                    <td className="px-4 py-3.5 max-w-xs">
                      <div className="font-bold text-slate-900 dark:text-zinc-50 text-sm">{proj.projectName}</div>
                      {proj.searchKey && (
                        <span className="inline-block mt-0.5 text-[10px] font-mono text-indigo-700 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 px-1.5 py-0.2 rounded">
                          {proj.searchKey}
                        </span>
                      )}
                      {proj.description && (
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 line-clamp-2 mt-0.5">{proj.description}</p>
                      )}
                    </td>

                    {/* Manager & Enterprise Unit */}
                    <td className="px-4 py-3.5">
                      {proj.projectManager ? (
                        <div className="font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                          <HardHat size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>{proj.projectManager}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-zinc-400 italic text-[11px]">Unassigned Manager</span>
                      )}
                      {proj.enterpriseUnit && (
                        <div className="text-[11px] text-slate-600 dark:text-zinc-300 flex items-center gap-1 mt-1 font-medium">
                          <Briefcase size={11} className="text-slate-400 dark:text-zinc-400 shrink-0" />
                          <span>{proj.enterpriseUnit}</span>
                        </div>
                      )}
                    </td>

                    {/* Location & Address */}
                    <td className="px-4 py-3.5 max-w-[200px]">
                      {proj.addressLine1 || proj.addressLine2 ? (
                        <div className="text-slate-700 dark:text-zinc-200 text-[11px] flex items-start gap-1">
                          <MapPin size={12} className="text-slate-400 dark:text-zinc-400 shrink-0 mt-0.5" />
                          <span className="line-clamp-2">
                            {[proj.addressLine1, proj.addressLine2].filter(Boolean).join(', ')}
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-zinc-400 italic text-[11px]">No address</span>
                      )}
                      {proj.phone && (
                        <div className="text-[10px] text-slate-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                          <Phone size={10} className="text-slate-400 dark:text-zinc-400" />
                          <span>{proj.phone}</span>
                        </div>
                      )}
                      {proj.email && (
                        <div className="text-[10px] text-slate-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                          <Mail size={10} className="text-slate-400 dark:text-zinc-400" />
                          <span className="truncate max-w-[160px]">{proj.email}</span>
                        </div>
                      )}
                    </td>

                    {/* Resources */}
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col gap-1">
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-2 py-0.5 rounded border border-slate-200 dark:border-obsidian-700">
                          <Users size={11} className="text-blue-600 dark:text-blue-400" />
                          <span>{proj.employeeCount} Workforce</span>
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-2 py-0.5 rounded border border-slate-200 dark:border-obsidian-700">
                          <Wrench size={11} className="text-amber-600 dark:text-amber-400" />
                          <span>{proj.equipmentCount} Equipment</span>
                        </span>
                        {proj.dailySheetCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 bg-slate-100 dark:bg-obsidian-800 px-2 py-0.5 rounded border border-slate-200 dark:border-obsidian-700">
                            <FileText size={11} className="text-violet-600 dark:text-violet-400" />
                            <span>{proj.dailySheetCount} Sheets</span>
                          </span>
                        )}
                        {proj.primaryAdmin ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-500/30">
                            <Shield size={10} className="text-emerald-600 dark:text-emerald-400" />
                            <span>@{proj.primaryAdmin.username}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-500/30">
                            No Admin
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Status */}
                    <td className="px-4 py-3.5">
                      {proj.status === 'active' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-2.5 py-1 rounded-full">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Active
                        </span>
                      )}
                      {proj.status === 'on_hold' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2.5 py-1 rounded-full">
                          <Clock size={11} className="text-amber-600 dark:text-amber-400" />
                          On Hold
                        </span>
                      )}
                      {proj.status === 'completed' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 px-2.5 py-1 rounded-full">
                          <Check size={11} className="text-blue-600 dark:text-blue-400" />
                          Completed
                        </span>
                      )}
                      {proj.status === 'suspended' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-2.5 py-1 rounded-full">
                          <AlertTriangle size={11} className="text-red-600 dark:text-red-400" />
                          Suspended
                        </span>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="px-4 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-1.5 flex-wrap">
                        {/* Single entry point into the site's Admin portal so Super Admin can access Data Entry, Reports, and all site tools from one place */}
                        <button
                          type="button"
                          onClick={() => {
                            switchActiveSite(proj.id, `${proj.projectCode} — ${proj.projectName}`);
                            navigate('/admin');
                          }}
                          title={`Open ${proj.projectCode} site portal (Data Entry, Reports & all site tools)`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 hover:bg-blue-100 dark:hover:bg-blue-500/20 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <ExternalLink size={11} />
                          <span>Open Site</span>
                        </button>

                        {/* Assign Project Activity Codes */}
                        <button
                          type="button"
                          onClick={() => navigate(`/super-admin/activity-codes?tab=projects&projectId=${proj.id}`)}
                          title={`Manage Activity Codes for ${proj.projectCode}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Layers size={11} />
                          <span>Activity Codes</span>
                        </button>

                        {/* Edit Project */}
                        <button
                          onClick={() => openEditModal(proj)}
                          title="Edit project details"
                          className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:bg-violet-500/15 rounded-md border border-slate-200 dark:border-obsidian-700 transition-colors cursor-pointer"
                        >
                          <Edit size={13} />
                        </button>

                        {/* Reset Site Admin Password (if exists) or Assign Admin */}
                        {proj.primaryAdmin ? (
                          <button
                            onClick={() => handleResetAdminPassword(proj)}
                            title="Reset site admin password"
                            className="p-1.5 text-slate-500 dark:text-zinc-400 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 rounded-md border border-slate-200 dark:border-obsidian-700 transition-colors cursor-pointer"
                          >
                            <Key size={13} />
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              openEditModal(proj);
                              setCreateAdminAccount(true);
                            }}
                            title="Assign Site Admin to this project"
                            className="p-1.5 text-amber-600 dark:text-amber-400 hover:text-amber-800 hover:bg-amber-50 dark:hover:bg-amber-500/15 rounded-md border border-amber-200 dark:border-amber-500/30 transition-colors cursor-pointer"
                          >
                            <Shield size={13} />
                          </button>
                        )}

                        {/* Status Toggle Dropdown / Button */}
                        {proj.status === 'active' ? (
                          <button
                            onClick={() => handleToggleStatus(proj, 'on_hold')}
                            title="Put on hold"
                            className="px-2 py-1 text-[10px] font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 hover:bg-amber-100 dark:hover:bg-amber-500/25 rounded transition-colors cursor-pointer"
                          >
                            Hold
                          </button>
                        ) : (
                          <button
                            onClick={() => handleToggleStatus(proj, 'active')}
                            title="Activate project"
                            className="px-2 py-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 rounded transition-colors cursor-pointer"
                          >
                            Activate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Project Registration / Edit Modal ──────────────────────── */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-obsidian-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-obsidian-700 max-w-2xl w-full overflow-hidden max-h-[92vh] flex flex-col animate-scale-in">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-violet-900 to-indigo-900 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Building2 size={20} className="text-violet-200" />
                <div>
                  <h3 className="text-sm font-bold">
                    {editingProject ? `Edit Project: ${editingProject.projectCode}` : 'Register New Construction Project'}
                  </h3>
                  <p className="text-[11px] text-violet-200">
                    {editingProject
                      ? 'Update operational parameters and manager allocation'
                      : 'Onboard a new construction site and optionally set up initial site admin credentials'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-white/70 hover:text-white transition-colors cursor-pointer p-1"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveProject} className="p-6 overflow-y-auto flex flex-col gap-4 text-slate-900 dark:text-zinc-50">
              {formError && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg p-2.5 flex items-center gap-1.5">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Section 1: Identification */}
              <div className="bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl p-4 space-y-3">
                <div className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Layers size={13} className="text-violet-700 dark:text-violet-400" />
                  <span>1. Project Identification</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Code */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Project Code (M-Code) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      disabled={!!editingProject}
                      placeholder="e.g. 530, 550, or PRJ-530"
                      value={formCode}
                      onChange={handleCodeChange}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-500"
                    />
                  </div>

                  {/* Subdomain (Site Route) */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Routing Subdomain <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      disabled={!!editingProject}
                      placeholder="e.g. 530 (used for site URL/routing)"
                      value={formSubdomain}
                      onChange={(e) => setFormSubdomain(e.target.value.toLowerCase())}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono disabled:bg-slate-100 dark:disabled:bg-obsidian-850 disabled:text-slate-500"
                    />
                  </div>
                </div>

                {/* Name */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                    Full Project Title <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Kandy Expressway Phase 2 - Kadugannawa Section"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-medium"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Short Search Key */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Short Alias / Search Key
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. KND-HWY or CEP-02"
                      value={formSearchKey}
                      onChange={(e) => setFormSearchKey(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono"
                    />
                  </div>

                  {/* Enterprise Unit */}
                  <Select
                    label="Enterprise Unit / Division"
                    value={formEnterpriseUnit}
                    onChange={(e) => setFormEnterpriseUnit(e.target.value)}
                  >
                    <option value="">— Select Enterprise Unit —</option>
                    {ENTERPRISE_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {/* Section 2: Management & Location */}
              <div className="bg-slate-50 dark:bg-obsidian-850 border border-slate-200 dark:border-obsidian-700 rounded-xl p-4 space-y-3">
                <div className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 uppercase tracking-wider flex items-center gap-1.5">
                  <HardHat size={13} className="text-amber-600 dark:text-amber-400" />
                  <span>2. Management & Site Location</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Project Manager */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Project Manager / Lead Engineer
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Eng. Rohan Wickramaratne"
                      value={formProjectManager}
                      onChange={(e) => setFormProjectManager(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>

                  {/* Address Code / Depot */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Depot / Site Code
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. DEPOT-KND-01"
                      value={formAddressCode}
                      onChange={(e) => setFormAddressCode(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Address Line 1 */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Site Address Line 1
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. No. 45, Site Office, Kadugannawa"
                      value={formAddressLine1}
                      onChange={(e) => setFormAddressLine1(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>

                  {/* Address Line 2 */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      City / District
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Kandy, Central Province"
                      value={formAddressLine2}
                      onChange={(e) => setFormAddressLine2(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Phone */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Site Phone
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 081-2384910"
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>

                  {/* Email */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                      Site Email
                    </label>
                    <input
                      type="email"
                      placeholder="e.g. site530@maga.lk"
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>

                  {/* Status */}
                  <Select
                    label="Project Status"
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as any)}
                    className="capitalize"
                  >
                    <option value="active">Active</option>
                    <option value="on_hold">On Hold</option>
                    <option value="completed">Completed</option>
                    <option value="suspended">Suspended</option>
                  </Select>
                </div>

                {/* Description */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                    Scope of Work / Description
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Brief description of the project scope, civil works, contract details..."
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>
              </div>

              {/* Section 3: Site Administrator Account (Visible in Both Add & Edit Modes) */}
              <div className="bg-emerald-50/60 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200 uppercase tracking-wider flex items-center gap-1.5">
                    <Shield size={13} className="text-emerald-700 dark:text-emerald-400" />
                    <span>
                      {editingProject?.primaryAdmin
                        ? '3. Site Administrator Account'
                        : editingProject
                        ? '3. Assign Site Administrator'
                        : '3. Initial Site Administrator (Optional)'}
                    </span>
                  </div>

                  {/* Toggle checkbox if no admin currently exists */}
                  {(!editingProject || !editingProject.primaryAdmin) && (
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-emerald-800 dark:text-emerald-300">
                      <input
                        type="checkbox"
                        checked={createAdminAccount}
                        onChange={(e) => setCreateAdminAccount(e.target.checked)}
                        className="rounded text-violet-600 dark:text-violet-400 focus:ring-violet-500"
                      />
                      <span>
                        {editingProject ? 'Assign Site Admin' : 'Create Site Admin Account'}
                      </span>
                    </label>
                  )}

                  {/* Badge showing active status if admin exists */}
                  {editingProject?.primaryAdmin && (
                    <span className="text-[10px] font-mono text-emerald-800 dark:text-emerald-300 bg-white dark:bg-obsidian-900 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-500/40 font-semibold">
                      Current: @{editingProject.primaryAdmin.username}
                    </span>
                  )}
                </div>

                {/* Show admin inputs when admin exists or checkbox is checked */}
                {(createAdminAccount || editingProject?.primaryAdmin) ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                        Admin Full Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required={createAdminAccount || !!editingProject?.primaryAdmin}
                        placeholder="e.g. Site Admin 530"
                        value={formAdminFullName}
                        onChange={(e) => setFormAdminFullName(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide mb-1">
                        Admin Username <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required={createAdminAccount || !!editingProject?.primaryAdmin}
                        placeholder="e.g. admin530"
                        value={formAdminUsername}
                        onChange={(e) => setFormAdminUsername(e.target.value.toLowerCase())}
                        className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-zinc-200 uppercase tracking-wide">
                          {editingProject?.primaryAdmin ? 'New Password' : 'Temporary Password'}
                        </label>
                        <span className="text-[10px] text-slate-400 dark:text-zinc-400 font-normal">
                          {editingProject?.primaryAdmin ? 'Leave blank to keep' : 'Auto-generated'}
                        </span>
                      </div>
                      <input
                        type="text"
                        placeholder={
                          editingProject?.primaryAdmin
                            ? 'Leave blank to keep current'
                            : 'Leave blank to auto-generate'
                        }
                        value={formAdminPassword}
                        onChange={(e) => setFormAdminPassword(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-obsidian-700 rounded-lg bg-white dark:bg-obsidian-900 text-slate-900 dark:text-zinc-50 placeholder:text-slate-400 focus:bg-white focus:text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400 font-mono"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-300 italic pt-1">
                    No site administrator assigned yet. Check the box above if you want to create an admin user for this project.
                  </p>
                )}
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-obsidian-700">
                <Button variant="outline" onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="royal"
                  isLoading={isSubmitting}
                  loadingText="Saving…"
                >
                  {editingProject ? 'Update Project' : 'Save & Register Project'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(resettingAdminProject)}
        title="Reset Site Admin Password"
        subtitle={
          resettingAdminProject
            ? `${resettingAdminProject.projectName} (${resettingAdminProject.projectCode})`
            : undefined
        }
        description="Are you sure you want to reset the admin password for this project? A new temporary password will be generated immediately."
        confirmLabel="Reset Password"
        confirmVariant="danger"
        isProcessing={isResettingAdmin}
        onConfirm={handleConfirmResetAdminPassword}
        onClose={() => setResettingAdminProject(null)}
      />
    </div>
  );
}
