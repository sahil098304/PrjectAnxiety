import { Wifi, WifiOff, RefreshCw } from 'lucide-react';
import type { SocketConnectionState } from '../types';

interface SocketStatusBadgeProps {
  state: SocketConnectionState;
  transportName?: string;
}

export function SocketStatusBadge({
  state,
  transportName,
}: SocketStatusBadgeProps) {
  if (state === 'connected') {
    return (
      <div
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 text-emerald-800 text-xs font-medium whitespace-nowrap shrink-0"
        title={`Socket.IO active (${transportName || 'websocket'})`}
      >
        <span className="h-2 w-2 rounded-full bg-emerald-600 animate-pulse" aria-hidden="true" />
        <Wifi className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
        <span>Live Connected</span>
      </div>
    );
  }

  if (state === 'connecting' || state === 'reconnecting') {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-amber-200 bg-amber-50/80 text-amber-800 text-xs font-medium whitespace-nowrap shrink-0">
        <RefreshCw className="w-3.5 h-3.5 text-amber-700 animate-spin" aria-hidden="true" />
        <span>{state === 'connecting' ? 'Connecting...' : 'Reconnecting...'}</span>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-red-200 bg-red-50/80 text-red-800 text-xs font-medium whitespace-nowrap shrink-0">
      <WifiOff className="w-3.5 h-3.5 text-red-700" aria-hidden="true" />
      <span>Disconnected</span>
    </div>
  );
}
