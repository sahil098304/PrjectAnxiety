import type {
  AdminAuthStatus,
  AuthResponse,
  Complaint,
  ComplaintCategory,
  ComplaintPriority,
  ComplaintsListResponse,
  ComplaintStats,
  ComplaintStatus,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      res.status
    );
  }
  return data as T;
}

export function fetchAdminStatus(): Promise<AdminAuthStatus> {
  return requestJson<AdminAuthStatus>('/api/auth/admin-status');
}

export function claimAdminAccount(payload: {
  full_name: string;
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/admin-claim', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function loginAdmin(payload: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/admin-login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function registerStudent(payload: {
  full_name: string;
  student_id: string;
  email: string;
  department: string;
  password: string;
}): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/student-register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function loginStudent(payload: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return requestJson<AuthResponse>('/api/auth/student-login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchComplaints(
  token: string,
  since?: string | null
): Promise<ComplaintsListResponse> {
  const query = since ? `?since=${encodeURIComponent(since)}` : '';
  return requestJson<ComplaintsListResponse>(`/api/complaints${query}`, {}, token);
}

export function submitStudentComplaint(
  token: string,
  payload: {
    title: string;
    category: ComplaintCategory;
    priority: ComplaintPriority;
    location: string;
    description: string;
  }
): Promise<{ complaint: Complaint; stats: ComplaintStats }> {
  return requestJson<{ complaint: Complaint; stats: ComplaintStats }>(
    '/api/complaints',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function updateComplaintStatus(
  token: string,
  complaintId: number,
  payload: {
    status: ComplaintStatus;
    admin_note: string;
  }
): Promise<{ complaint: Complaint; stats: ComplaintStats }> {
  return requestJson<{ complaint: Complaint; stats: ComplaintStats }>(
    `/api/complaints/${complaintId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    token
  );
}
