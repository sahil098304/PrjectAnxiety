import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  FilePlus2,
  Inbox,
  LogOut,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useComplaintSocket } from '../hooks/useComplaintSocket';
import {
  ApiError,
  fetchComplaints,
  submitStudentComplaint,
} from '../lib/api';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_PRIORITIES,
  COMPLAINT_STATUSES,
  type Complaint,
  type ComplaintCategory,
  type ComplaintPriority,
  type ComplaintStats,
  type ComplaintStatus,
  type User,
} from '../types';
import { SocketStatusBadge } from './SocketStatusBadge';
import { PriorityText, StatusLabel } from './StatusLabel';

interface StudentPortalProps {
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

export function StudentPortal({ token, user, onLogout }: StudentPortalProps) {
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

  // Active tab: tracker vs submit
  const [activeTab, setActiveTab] = useState<'tracker' | 'submit'>('tracker');

  // New complaint form state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ComplaintCategory>('Facilities & Housing');
  const [priority, setPriority] = useState<ComplaintPriority>('Medium');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedConfirmation, setSubmittedConfirmation] = useState<string | null>(
    null
  );

  // Tracker filtering & detail selection
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | ComplaintStatus>('All');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Real-time update highlight & banner
  const [highlightedIds, setHighlightedIds] = useState<Set<number>>(new Set());
  const [statusToast, setStatusToast] = useState<{
    id: number;
    code: string;
    status: ComplaintStatus;
    title: string;
  } | null>(null);

  const highlightTimersRef = useRef<Map<number, number>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const triggerHighlight = useCallback((complaintId: number) => {
    setHighlightedIds((prev) => {
      const next = new Set(prev);
      next.add(complaintId);
      return next;
    });
    const prevTimer = highlightTimersRef.current.get(complaintId);
    if (prevTimer) window.clearTimeout(prevTimer);
    const timer = window.setTimeout(() => {
      setHighlightedIds((prev) => {
        const next = new Set(prev);
        next.delete(complaintId);
        return next;
      });
      highlightTimersRef.current.delete(complaintId);
    }, 6000);
    highlightTimersRef.current.set(complaintId, timer);
  }, []);

  useEffect(() => {
    return () => {
      highlightTimersRef.current.forEach((t) => window.clearTimeout(t));
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadStudentComplaints = useCallback(async () => {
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
        err instanceof ApiError ? err.message : 'Failed to load your complaints.'
      );
    } finally {
      setLoading(false);
    }
  }, [token, selectedId]);

  useEffect(() => {
    loadStudentComplaints();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleStudentCreated = useCallback(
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
        if (prev.some((c) => c.id === complaint.id)) {
          return prev.map((c) => (c.id === complaint.id ? complaint : c));
        }
        return [complaint, ...prev];
      });
      setStats(nextStats);
      if (server_time) setLastServerTime(server_time);
    },
    []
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

      triggerHighlight(complaint.id);
      setStatusToast({
        id: complaint.id,
        code: complaint.complaint_code,
        status: complaint.status,
        title: complaint.title,
      });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setStatusToast(null);
      }, 8000);
    },
    [triggerHighlight]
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

      setComplaints((prev) => {
        const map = new Map(prev.map((c) => [c.id, c]));
        for (const item of missed) {
          map.set(item.id, item);
        }
        return Array.from(map.values()).sort((a, b) =>
          b.created_at.localeCompare(a.created_at)
        );
      });
      missed.forEach((c) => triggerHighlight(c.id));
    },
    [triggerHighlight]
  );

  const { connectionState, transportName, requestSync } = useComplaintSocket({
    token,
    role: 'student',
    lastServerTime,
    onStudentComplaintCreated: handleStudentCreated,
    onStatusUpdated: handleStatusUpdated,
    onSyncState: handleSyncState,
  });

  const handleComplaintSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmittedConfirmation(null);
    setSubmitting(true);

    try {
      const res = await submitStudentComplaint(token, {
        title,
        category,
        priority,
        location,
        description,
      });

      setComplaints((prev) => {
        if (prev.some((c) => c.id === res.complaint.id)) {
          return prev;
        }
        return [res.complaint, ...prev];
      });
      setStats(res.stats);
      setSelectedId(res.complaint.id);
      setSubmittedConfirmation(
        `Complaint ${res.complaint.complaint_code} saved and dispatched to the Administrator Desk.`
      );
      setTitle('');
      setLocation('');
      setDescription('');
      setActiveTab('tracker');
      triggerHighlight(res.complaint.id);
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : 'Unable to submit complaint.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.complaint_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q)
      );
    });
  }, [complaints, searchQuery, statusFilter]);

  const selectedComplaint = useMemo(
    () => complaints.find((c) => c.id === selectedId) ?? null,
    [complaints, selectedId]
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* 3-Zone Top Header */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            CampusVoice
          </span>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActiveTab('tracker')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'tracker'
                  ? 'text-blue-700 underline underline-offset-4'
                  : ''
              }`}
            >
              My Complaints
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('submit');
                setSubmittedConfirmation(null);
              }}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'submit'
                  ? 'text-blue-700 underline underline-offset-4'
                  : ''
              }`}
            >
              Submit Complaint
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('submit')}
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New Complaint</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl w-full mx-auto px-6 py-6 flex-1 space-y-6">
        {/* Student Identity & Live Connection Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h1 className="font-display text-xl font-semibold text-slate-900">
              {user.full_name}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono tabular-nums">
                {user.student_id || 'Student'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{user.department}</span>
              <span aria-hidden="true">·</span>
              <span>{user.email}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <SocketStatusBadge
              state={connectionState}
              transportName={transportName}
            />
            <button
              type="button"
              onClick={() => {
                requestSync();
                void loadStudentComplaints();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sync</span>
            </button>
          </div>
        </div>

        {/* Live Status Update Notification Banner */}
        {statusToast && (
          <div
            role="status"
            aria-live="polite"
            className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3 min-w-0 text-sm text-slate-900">
              <Bell className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <span className="font-semibold">Administrator Update</span>
                <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
                <span className="font-mono text-xs font-medium text-emerald-800">
                  {statusToast.code}
                </span>
                <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
                <span>
                  Status is now <strong>{statusToast.status}</strong>
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedId(statusToast.id);
                setActiveTab('tracker');
                setStatusToast(null);
              }}
              className="px-3 py-1 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors whitespace-nowrap shrink-0"
            >
              View Update
            </button>
          </div>
        )}

        {submittedConfirmation && (
          <div
            role="status"
            className="px-4 py-3 bg-blue-50 border border-blue-200 rounded-md flex items-center justify-between gap-4 text-sm text-blue-900"
          >
            <span>{submittedConfirmation}</span>
            <button
              type="button"
              onClick={() => setSubmittedConfirmation(null)}
              aria-label="Dismiss message"
              className="p-1 text-blue-700 hover:text-blue-900"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Student KPI Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-md p-4">
            <p className="text-xs font-medium text-slate-500">Submitted</p>
            <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums mt-1">
              {stats.total}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-md p-4">
            <p className="text-xs font-medium text-amber-700">Pending</p>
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

        {activeTab === 'submit' ? (
          <section className="bg-white border border-slate-200 rounded-md p-6 sm:p-8 max-w-3xl">
            <div className="mb-6">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                File a University Complaint
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Submitted complaints receive a unique tracking ID and route
                immediately to the live administrator desk.
              </p>
            </div>

            {submitError && (
              <div
                role="alert"
                className="mb-5 px-4 py-3 rounded-md border border-red-200 bg-red-50 text-sm text-red-800"
              >
                {submitError}
              </div>
            )}

            <form onSubmit={handleComplaintSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="complaint-title"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Complaint Subject
                </label>
                <input
                  id="complaint-title"
                  type="text"
                  required
                  minLength={5}
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., HVAC failure in Engineering Building Lecture Hall 204"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="complaint-category"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Category
                  </label>
                  <select
                    id="complaint-category"
                    value={category}
                    onChange={(e) =>
                      setCategory(e.target.value as ComplaintCategory)
                    }
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {COMPLAINT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="complaint-priority"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Priority Level
                  </label>
                  <select
                    id="complaint-priority"
                    value={priority}
                    onChange={(e) =>
                      setPriority(e.target.value as ComplaintPriority)
                    }
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {COMPLAINT_PRIORITIES.map((pri) => (
                      <option key={pri} value={pri}>
                        {pri}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="complaint-location"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Campus Location (optional)
                  </label>
                  <input
                    id="complaint-location"
                    type="text"
                    maxLength={120}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Building / Room / Dorm"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="complaint-description"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Detailed Description
                </label>
                <textarea
                  id="complaint-description"
                  required
                  minLength={15}
                  maxLength={3000}
                  rows={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the issue clearly, when it started, and any impact on classes or campus safety..."
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('tracker')}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'Submitting...' : 'Submit Complaint'}</span>
                </button>
              </div>
            </form>
          </section>
        ) : (
          <div className="space-y-4">
            {/* Search & Filter Toolbar */}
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
                  placeholder="Search your complaints by ID, title, or location..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded bg-slate-50 focus:bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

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

            {/* My Complaints List + Live Tracking Detail */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <section className="lg:col-span-7 bg-white border border-slate-200 rounded-md overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    My Complaint Tracker
                  </h2>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {filteredComplaints.length} records
                  </span>
                </div>

                {loadError && (
                  <div className="p-4 text-sm text-red-700 bg-red-50 border-b border-red-200">
                    {loadError}
                  </div>
                )}

                {loading ? (
                  <div className="divide-y divide-slate-100">
                    {[1, 2, 3].map((r) => (
                      <div key={r} className="p-4 animate-pulse space-y-2">
                        <div className="h-4 bg-slate-200 rounded w-1/3" />
                        <div className="h-3 bg-slate-100 rounded w-2/3" />
                      </div>
                    ))}
                  </div>
                ) : filteredComplaints.length === 0 ? (
                  <div className="px-6 py-14 text-center space-y-3">
                    <Inbox
                      className="w-8 h-8 text-slate-300 mx-auto"
                      aria-hidden="true"
                    />
                    <p className="text-sm font-medium text-slate-900">
                      {complaints.length === 0
                        ? 'You have not filed any complaints yet'
                        : 'No matching complaints found'}
                    </p>
                    {complaints.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('submit')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Submit First Complaint</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {filteredComplaints.map((c) => {
                      const isSelected = c.id === selectedId;
                      const isHighlighted = highlightedIds.has(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedId(c.id)}
                          className={`w-full text-left px-4 py-3.5 transition-colors hover:bg-slate-50 ${
                            isHighlighted ? 'animate-new-complaint' : ''
                          } ${isSelected ? 'bg-slate-100/80' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span className="font-mono font-medium text-slate-800 tabular-nums">
                                  {c.complaint_code}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{c.category}</span>
                                <span aria-hidden="true">·</span>
                                <PriorityText priority={c.priority} />
                              </div>

                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {c.title}
                              </p>

                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span>
                                  Updated{' '}
                                  <span className="font-mono tabular-nums">
                                    {formatTimestamp(c.updated_at)}
                                  </span>
                                </span>
                                {c.location && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{c.location}</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="shrink-0 pt-0.5">
                              <StatusLabel status={c.status} />
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="lg:col-span-5 bg-white border border-slate-200 rounded-md p-5">
                {!selectedComplaint ? (
                  <div className="py-16 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-900">
                      Select a complaint to track
                    </p>
                    <p className="text-xs text-slate-500">
                      Live administrator status updates and official response notes
                      will appear here automatically without refreshing.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="border-b border-slate-200 pb-4 space-y-2">
                      <div className="flex items-center justify-between gap-3">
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

                    <div>
                      <h4 className="text-xs font-medium text-slate-500 mb-1.5">
                        Submitted Details
                      </h4>
                      <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                        {selectedComplaint.description}
                      </p>
                    </div>

                    {selectedComplaint.admin_note && (
                      <div className="border border-slate-200 bg-slate-50 rounded-md p-3.5 space-y-1">
                        <h4 className="text-xs font-semibold text-slate-900">
                          Latest Administrator Response
                        </h4>
                        <p className="text-sm text-slate-700 whitespace-pre-wrap">
                          {selectedComplaint.admin_note}
                        </p>
                      </div>
                    )}

                    <div className="border-t border-slate-200 pt-4 space-y-3">
                      <h4 className="text-xs font-medium text-slate-500">
                        Live Status History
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
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
