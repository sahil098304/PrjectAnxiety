import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Inbox,
  LogOut,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useComplaintSocket } from '../hooks/useComplaintSocket';
import {
  ApiError,
  fetchComplaints,
  updateComplaintStatus,
} from '../lib/api';
import { playNotificationChime, unlockAudio } from '../lib/sound';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  type Complaint,
  type ComplaintStats,
  type ComplaintStatus,
  type User,
} from '../types';
import { SocketStatusBadge } from './SocketStatusBadge';
import { PriorityText, StatusLabel } from './StatusLabel';

interface AdminDashboardProps {
  token: string;
  user: User;
  onLogout: () => void;
}

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function AdminDashboard({ token, user, onLogout }: AdminDashboardProps) {
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [stats, setStats] = useState<ComplaintStats>({
    total: 0,
    pending: 0,
    in_progress: 0,
    resolved: 0,
  });
  const [lastServerTime, setLastServerTime] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | ComplaintStatus>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');

  // Selection & status update state
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [draftStatus, setDraftStatus] = useState<ComplaintStatus>('Pending');
  const [draftNote, setDraftNote] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Real-time alert & sound settings
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const [highlightedIds, setHighlightedIds] = useState<Set<number>>(new Set());
  const [liveToast, setLiveToast] = useState<{
    id: number;
    code: string;
    title: string;
    studentName: string;
  } | null>(null);

  const highlightTimeoutsRef = useRef<Map<number, number>>(new Map());
  const toastTimeoutRef = useRef<number | null>(null);

  const triggerRowHighlight = useCallback((complaintId: number) => {
    setHighlightedIds((prev) => {
      const next = new Set(prev);
      next.add(complaintId);
      return next;
    });
    const existingTimer = highlightTimeoutsRef.current.get(complaintId);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
    }
    const timer = window.setTimeout(() => {
      setHighlightedIds((prev) => {
        const next = new Set(prev);
        next.delete(complaintId);
        return next;
      });
      highlightTimeoutsRef.current.delete(complaintId);
    }, 6000);
    highlightTimeoutsRef.current.set(complaintId, timer);
  }, []);

  const showNewComplaintBanner = useCallback((complaint: Complaint) => {
    setLiveToast({
      id: complaint.id,
      code: complaint.complaint_code,
      title: complaint.title,
      studentName: complaint.student_name,
    });
    if (toastTimeoutRef.current) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setLiveToast(null);
    }, 8000);
  }, []);

  useEffect(() => {
    return () => {
      highlightTimeoutsRef.current.forEach((timer) => window.clearTimeout(timer));
      if (toastTimeoutRef.current) window.clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  // Initial database fetch on mount
  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchComplaints(token);
      setComplaints(data.complaints);
      setStats(data.stats);
      setLastServerTime(data.server_time);
      if (data.complaints.length > 0 && selectedId === null) {
        setSelectedId(data.complaints[0].id);
      }
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'Failed to load complaints.'
      );
    } finally {
      setLoading(false);
    }
  }, [token, selectedId]);

  useEffect(() => {
    loadInitialData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const selectedComplaint = useMemo(
    () => complaints.find((c) => c.id === selectedId) ?? null,
    [complaints, selectedId]
  );

  useEffect(() => {
    if (selectedComplaint) {
      setDraftStatus(selectedComplaint.status);
      setDraftNote(selectedComplaint.admin_note || '');
      setUpdateFeedback(null);
    }
  }, [selectedComplaint?.id, selectedComplaint?.status, selectedComplaint?.admin_note]);

  // Real-time Socket.IO handlers
  const handleNewComplaint = useCallback(
    ({
      complaint,
      stats: nextStats,
      server_time,
    }: {
      complaint: Complaint;
      stats: ComplaintStats;
      server_time?: string;
    }) => {
      let wasAdded = false;
      setComplaints((prev) => {
        if (prev.some((c) => c.id === complaint.id)) {
          return prev.map((c) => (c.id === complaint.id ? complaint : c));
        }
        wasAdded = true;
        return [complaint, ...prev];
      });
      setStats(nextStats);
      if (server_time) setLastServerTime(server_time);

      if (wasAdded) {
        triggerRowHighlight(complaint.id);
        showNewComplaintBanner(complaint);
        if (soundEnabledRef.current) {
          void playNotificationChime();
        }
      }
    },
    [showNewComplaintBanner, triggerRowHighlight]
  );

  const handleStatusUpdated = useCallback(
    ({
      complaint,
      stats: nextStats,
      server_time,
    }: {
      complaint: Complaint;
      stats: ComplaintStats;
      server_time?: string;
    }) => {
      setComplaints((prev) => {
        const exists = prev.some((c) => c.id === complaint.id);
        if (!exists) return [complaint, ...prev];
        return prev.map((c) => (c.id === complaint.id ? complaint : c));
      });
      setStats(nextStats);
      if (server_time) setLastServerTime(server_time);
    },
    []
  );

  const handleSyncState = useCallback(
    ({
      complaints: missed,
      stats: nextStats,
      server_time,
    }: {
      complaints: Complaint[];
      stats: ComplaintStats;
      server_time?: string;
    }) => {
      if (server_time) setLastServerTime(server_time);
      setStats(nextStats);
      if (!missed.length) return;

      const newlyArrived: Complaint[] = [];
      setComplaints((prev) => {
        const existingMap = new Map(prev.map((c) => [c.id, c]));
        for (const item of missed) {
          if (!existingMap.has(item.id)) {
            newlyArrived.push(item);
          }
          existingMap.set(item.id, item);
        }
        return Array.from(existingMap.values()).sort((a, b) =>
          b.created_at.localeCompare(a.created_at)
        );
      });

      if (newlyArrived.length > 0) {
        newlyArrived.forEach((c) => triggerRowHighlight(c.id));
        showNewComplaintBanner(newlyArrived[0]);
        if (soundEnabledRef.current) {
          void playNotificationChime();
        }
      }
    },
    [showNewComplaintBanner, triggerRowHighlight]
  );

  const { connectionState, transportName, requestSync } = useComplaintSocket({
    token,
    role: 'admin',
    lastServerTime,
    onNewComplaint: handleNewComplaint,
    onStatusUpdated: handleStatusUpdated,
    onSyncState: handleSyncState,
  });

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (categoryFilter !== 'All' && c.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        c.complaint_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.student_name.toLowerCase().includes(q) ||
        (c.student_university_id || '').toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [complaints, searchQuery, statusFilter, categoryFilter]);

  const handleToggleSound = async () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      await unlockAudio();
      await playNotificationChime();
    }
  };

  const handleStatusSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComplaint) return;

    setUpdatingStatus(true);
    setUpdateFeedback(null);
    try {
      const res = await updateComplaintStatus(token, selectedComplaint.id, {
        status: draftStatus,
        admin_note: draftNote,
      });
      setComplaints((prev) =>
        prev.map((c) => (c.id === res.complaint.id ? res.complaint : c))
      );
      setStats(res.stats);
      setUpdateFeedback({
        type: 'success',
        message: `Updated ${res.complaint.complaint_code} to ${res.complaint.status} and notified student.`,
      });
    } catch (err) {
      setUpdateFeedback({
        type: 'error',
        message:
          err instanceof ApiError ? err.message : 'Failed to update complaint status.',
      });
    } finally {
      setUpdatingStatus(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar Navigation */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between lg:block">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            CampusVoice
          </span>
          <p className="hidden lg:block text-xs text-slate-500 mt-0.5">
            Administrator Console
          </p>
        </div>

        <nav className="p-3 space-y-1 flex lg:flex-col overflow-x-auto lg:overflow-visible flex-1">
          <button
            type="button"
            onClick={() => setStatusFilter('All')}
            className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === 'All'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>All Complaints</span>
            <span className="font-mono text-xs tabular-nums opacity-80">
              {stats.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('Pending')}
            className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === 'Pending'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>Pending Queue</span>
            <span className="font-mono text-xs tabular-nums opacity-80">
              {stats.pending}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('In Progress')}
            className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === 'In Progress'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>In Progress</span>
            <span className="font-mono text-xs tabular-nums opacity-80">
              {stats.in_progress}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('Resolved')}
            className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === 'Resolved'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>Resolved Archive</span>
            <span className="font-mono text-xs tabular-nums opacity-80">
              {stats.resolved}
            </span>
          </button>
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3 hidden lg:block">
          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-500">
              Alert Audio Settings
            </span>
            <button
              type="button"
              onClick={handleToggleSound}
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium border border-slate-200 rounded-md bg-slate-50 hover:bg-slate-100 text-slate-800 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                )}
                <span>{soundEnabled ? 'Sound Alerts On' : 'Sound Alerts Muted'}</span>
              </span>
              <span className="text-blue-700">
                {soundEnabled ? 'Mute' : 'Enable'}
              </span>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">
                {user.full_name}
              </p>
              <p className="text-xs text-slate-500 truncate">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Sign Out"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm text-slate-600 min-w-0">
            <span className="font-medium text-slate-900 whitespace-nowrap">
              Administrator Desk
            </span>
            <span aria-hidden="true">/</span>
            <span className="truncate">Live Complaint Feed</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleToggleSound}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-md bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              )}
              <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
            </button>

            <SocketStatusBadge
              state={connectionState}
              transportName={transportName}
            />

            <button
              type="button"
              onClick={() => {
                requestSync();
                void loadInitialData();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sync Queue</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-md whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        {/* Live New Complaint Notification Banner */}
        {liveToast && (
          <div
            role="status"
            aria-live="polite"
            className="mx-6 mt-5 px-4 py-3 bg-blue-50 border border-blue-200 rounded-md flex items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Bell className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              <div className="min-w-0 text-sm text-slate-900">
                <span className="font-semibold">New Complaint Received</span>
                <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
                <span className="font-mono text-xs font-medium text-blue-800">
                  {liveToast.code}
                </span>
                <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
                <span className="truncate">{liveToast.title}</span>
                <span className="text-slate-600"> ({liveToast.studentName})</span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedId(liveToast.id);
                  setLiveToast(null);
                }}
                className="px-3 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors whitespace-nowrap"
              >
                Inspect
              </button>
              <button
                type="button"
                onClick={() => setLiveToast(null)}
                aria-label="Dismiss notification"
                className="p-1 text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Real-Time KPI Summary Row */}
        <section className="px-6 pt-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-md p-4">
              <p className="text-xs font-medium text-slate-500">Total Complaints</p>
              <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
                {stats.total}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-md p-4">
              <p className="text-xs font-medium text-amber-700">Pending Review</p>
              <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
                {stats.pending}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-md p-4">
              <p className="text-xs font-medium text-blue-700">In Progress</p>
              <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
                {stats.in_progress}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-md p-4">
              <p className="text-xs font-medium text-emerald-700">Resolved</p>
              <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
                {stats.resolved}
              </p>
            </div>
          </div>
        </section>

        {/* Search & Filter Toolbar */}
        <section className="px-6 pt-5">
          <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by complaint ID, student name, ID, subject, or location..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded bg-slate-50 focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 text-xs font-medium border border-slate-200 rounded bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="All">All Categories</option>
                {COMPLAINT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded">
                {(['All', ...COMPLAINT_STATUSES] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Live Feed + Detail Inspector */}
        <main className="flex-1 px-6 py-5 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Live Complaints Table */}
          <section className="xl:col-span-7 bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Live Complaint Stream
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Showing {filteredComplaints.length} of {complaints.length}
              </span>
            </div>

            {loadError && (
              <div className="p-4 text-sm text-red-700 bg-red-50 border-b border-red-200">
                {loadError}
              </div>
            )}

            {loading ? (
              <div className="divide-y divide-slate-100">
                {[1, 2, 3, 4].map((row) => (
                  <div key={row} className="p-4 animate-pulse space-y-2">
                    <div className="h-4 bg-slate-200 rounded w-1/3" />
                    <div className="h-3 bg-slate-100 rounded w-2/3" />
                  </div>
                ))}
              </div>
            ) : filteredComplaints.length === 0 ? (
              <div className="px-6 py-14 text-center space-y-2">
                <Inbox className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-900">
                  {complaints.length === 0
                    ? 'No complaints submitted yet'
                    : 'No complaints match your active filters'}
                </p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {complaints.length === 0
                    ? 'When any registered student submits a complaint, it will appear at the top of this stream instantaneously.'
                    : 'Clear the search query or switch status filters to inspect other records.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredComplaints.map((complaint) => {
                  const isSelected = complaint.id === selectedId;
                  const isHighlighted = highlightedIds.has(complaint.id);
                  return (
                    <button
                      key={complaint.id}
                      type="button"
                      onClick={() => setSelectedId(complaint.id)}
                      className={`w-full text-left px-4 py-3.5 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                        isHighlighted ? 'animate-new-complaint' : ''
                      } ${isSelected ? 'bg-slate-100/80' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono font-medium text-slate-800 tabular-nums">
                              {complaint.complaint_code}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{complaint.category}</span>
                            <span aria-hidden="true">·</span>
                            <PriorityText priority={complaint.priority} />
                            {isHighlighted && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-blue-700 font-semibold">
                                  Just Received
                                </span>
                              </>
                            )}
                          </div>

                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {complaint.title}
                          </p>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span>{complaint.student_name}</span>
                            {complaint.student_university_id && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {complaint.student_university_id}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatTimestamp(complaint.created_at)}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0 pt-0.5">
                          <StatusLabel status={complaint.status} />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Selected Complaint Inspector & Status Action Panel */}
          <section className="xl:col-span-5 bg-white border border-slate-200 rounded-md p-5">
            {!selectedComplaint ? (
              <div className="py-16 text-center space-y-2">
                <p className="text-sm font-medium text-slate-900">
                  Select a complaint to inspect
                </p>
                <p className="text-xs text-slate-500">
                  Click any entry in the live feed to review details, add an official
                  note, and update its status in real time.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="border-b border-slate-200 pb-4 space-y-2">
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                      {selectedComplaint.complaint_code}
                    </span>
                    <StatusLabel status={selectedComplaint.status} />
                  </div>

                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    {selectedComplaint.title}
                  </h3>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{selectedComplaint.category}</span>
                    <span aria-hidden="true">·</span>
                    <PriorityText priority={selectedComplaint.priority} />
                    {selectedComplaint.location && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{selectedComplaint.location}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs border-b border-slate-200 pb-4">
                  <div>
                    <p className="text-slate-500">Submitted By</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {selectedComplaint.student_name}
                    </p>
                    <p className="text-slate-600">{selectedComplaint.student_email}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">University ID &amp; Dept</p>
                    <p className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                      {selectedComplaint.student_university_id || '—'}
                    </p>
                    <p className="text-slate-600">
                      {selectedComplaint.student_department || '—'}
                    </p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-medium text-slate-500 mb-1.5">
                    Complaint Description
                  </h4>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {selectedComplaint.description}
                  </p>
                </div>

                {/* Live Status Update Controls */}
                <form
                  onSubmit={handleStatusSave}
                  className="border-t border-slate-200 pt-5 space-y-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-2">
                      Update Complaint Status
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
                      {COMPLAINT_STATUSES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setDraftStatus(st)}
                          className={`py-2 px-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                            draftStatus === st
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-note"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Official Administrator Response Note (visible to student)
                    </label>
                    <textarea
                      id="admin-note"
                      rows={3}
                      value={draftNote}
                      onChange={(e) => setDraftNote(e.target.value)}
                      placeholder="Provide an update, assigned department, or resolution details..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {updateFeedback && (
                    <div
                      role="status"
                      className={`px-3 py-2 rounded text-xs border ${
                        updateFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {updateFeedback.message}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={updatingStatus}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {updatingStatus ? 'Updating...' : 'Update Status & Notify Student'}
                    </span>
                  </button>
                </form>

                {/* Status History Timeline */}
                {selectedComplaint.history.length > 0 && (
                  <div className="border-t border-slate-200 pt-5 space-y-3">
                    <h4 className="text-xs font-medium text-slate-500">
                      Audit Timeline
                    </h4>
                    <div className="space-y-3">
                      {selectedComplaint.history.map((entry) => (
                        <div
                          key={entry.id}
                          className="text-xs border-b border-slate-100 pb-2.5 last:border-b-0 last:pb-0"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-900">
                              {entry.status} · {entry.changed_by_name}
                            </span>
                            <span className="font-mono text-slate-500 tabular-nums">
                              {formatTimestamp(entry.created_at)}
                            </span>
                          </div>
                          {entry.note && (
                            <p className="text-slate-600 mt-1">{entry.note}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
