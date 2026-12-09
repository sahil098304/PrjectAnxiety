export type UserRole = 'student' | 'admin';

export type ComplaintStatus = 'Pending' | 'In Progress' | 'Resolved';

export type ComplaintPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export type ComplaintCategory =
  | 'Academic'
  | 'Facilities & Housing'
  | 'IT & Network'
  | 'Financial Aid'
  | 'Campus Safety'
  | 'Administrative';

export type SocketConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export interface User {
  id: number;
  full_name: string;
  email: string;
  student_id: string | null;
  department: string;
  role: UserRole;
  created_at: string;
}

export interface ComplaintHistoryEntry {
  id: number;
  status: ComplaintStatus;
  note: string;
  changed_by_name: string;
  changed_by_role: UserRole;
  created_at: string;
}

export interface Complaint {
  id: number;
  complaint_code: string;
  student_id: number;
  student_name: string;
  student_email: string;
  student_university_id: string | null;
  student_department: string | null;
  title: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  location: string;
  description: string;
  status: ComplaintStatus;
  admin_note: string;
  created_at: string;
  updated_at: string;
  history: ComplaintHistoryEntry[];
}

export interface ComplaintStats {
  total: number;
  pending: number;
  in_progress: number;
  resolved: number;
}

export interface AdminAuthStatus {
  env_passcode_configured: boolean;
  admin_claimed: boolean;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface ComplaintsListResponse {
  complaints: Complaint[];
  stats: ComplaintStats;
  server_time: string;
}

export const COMPLAINT_CATEGORIES: ComplaintCategory[] = [
  'Academic',
  'Facilities & Housing',
  'IT & Network',
  'Financial Aid',
  'Campus Safety',
  'Administrative',
];

export const COMPLAINT_PRIORITIES: ComplaintPriority[] = [
  'Low',
  'Medium',
  'High',
  'Urgent',
];

export const COMPLAINT_STATUSES: ComplaintStatus[] = [
  'Pending',
  'In Progress',
  'Resolved',
];
