import { AlertCircle, CheckCircle2, Clock } from 'lucide-react';
import type { ComplaintPriority, ComplaintStatus } from '../types';

export function StatusLabel({ status }: { status: ComplaintStatus }) {
  if (status === 'Pending') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
        <Clock className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
        <span>Pending</span>
      </span>
    );
  }

  if (status === 'In Progress') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 whitespace-nowrap shrink-0">
        <AlertCircle className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
        <span>In Progress</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
      <span>Resolved</span>
    </span>
  );
}

export function PriorityText({ priority }: { priority: ComplaintPriority }) {
  const colorMap: Record<ComplaintPriority, string> = {
    Low: 'text-slate-600',
    Medium: 'text-slate-800',
    High: 'text-amber-700 font-medium',
    Urgent: 'text-red-700 font-semibold',
  };

  return (
    <span className={`text-xs whitespace-nowrap shrink-0 ${colorMap[priority]}`}>
      {priority} Priority
    </span>
  );
}
