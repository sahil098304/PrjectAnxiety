import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  Complaint,
  ComplaintStats,
  SocketConnectionState,
  UserRole,
} from '../types';

interface SocketComplaintEvent {
  complaint: Complaint;
  stats: ComplaintStats;
  server_time?: string;
}

interface SocketSyncEvent {
  complaints: Complaint[];
  stats: ComplaintStats;
  server_time?: string;
}

interface UseComplaintSocketOptions {
  token: string | null;
  role: UserRole | null;
  lastServerTime: string | null;
  onNewComplaint?: (payload: SocketComplaintEvent) => void;
  onStudentComplaintCreated?: (payload: SocketComplaintEvent) => void;
  onStatusUpdated?: (payload: SocketComplaintEvent) => void;
  onSyncState?: (payload: SocketSyncEvent) => void;
  onAuthError?: (message: string) => void;
}

export function useComplaintSocket({
  token,
  role,
  lastServerTime,
  onNewComplaint,
  onStudentComplaintCreated,
  onStatusUpdated,
  onSyncState,
  onAuthError,
}: UseComplaintSocketOptions) {
  const [connectionState, setConnectionState] =
    useState<SocketConnectionState>('disconnected');
  const [transportName, setTransportName] = useState<string>('websocket');
  const socketRef = useRef<Socket | null>(null);
  const hasConnectedOnceRef = useRef(false);
  const lastServerTimeRef = useRef<string | null>(lastServerTime);

  const callbacksRef = useRef({
    onNewComplaint,
    onStudentComplaintCreated,
    onStatusUpdated,
    onSyncState,
    onAuthError,
  });

  useEffect(() => {
    callbacksRef.current = {
      onNewComplaint,
      onStudentComplaintCreated,
      onStatusUpdated,
      onSyncState,
      onAuthError,
    };
  }, [
    onNewComplaint,
    onStudentComplaintCreated,
    onStatusUpdated,
    onSyncState,
    onAuthError,
  ]);

  useEffect(() => {
    lastServerTimeRef.current = lastServerTime;
  }, [lastServerTime]);

  useEffect(() => {
    if (!token || !role) {
      setConnectionState('disconnected');
      hasConnectedOnceRef.current = false;
      return;
    }

    setConnectionState('connecting');
    hasConnectedOnceRef.current = false;

    const socket = io('/', {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000,
    });

    socketRef.current = socket;

    const updateTransport = () => {
      try {
        const name = socket.io.engine?.transport?.name;
        if (name) setTransportName(name);
      } catch {
        // Ignore transport inspection errors
      }
    };

    socket.on('connect', () => {
      setConnectionState('connected');
      updateTransport();
      socket.io.engine?.on('upgrade', updateTransport);

      if (hasConnectedOnceRef.current) {
        // Reconnection synchronization: retrieve any complaints missed while disconnected
        socket.emit('sync_missed', {
          since: lastServerTimeRef.current,
        });
      }
      hasConnectedOnceRef.current = true;
    });

    socket.on('disconnect', () => {
      setConnectionState('reconnecting');
    });

    socket.io.on('reconnect_attempt', () => {
      setConnectionState('reconnecting');
    });

    socket.io.on('reconnect_failed', () => {
      setConnectionState('disconnected');
    });

    socket.on('connect_error', () => {
      setConnectionState((prev) =>
        hasConnectedOnceRef.current ? 'reconnecting' : prev === 'connecting' ? 'reconnecting' : 'disconnected'
      );
    });

    socket.on('new_complaint', (payload: SocketComplaintEvent) => {
      if (payload.server_time) {
        lastServerTimeRef.current = payload.server_time;
      }
      callbacksRef.current.onNewComplaint?.(payload);
    });

    socket.on('student_complaint_created', (payload: SocketComplaintEvent) => {
      if (payload.server_time) {
        lastServerTimeRef.current = payload.server_time;
      }
      callbacksRef.current.onStudentComplaintCreated?.(payload);
    });

    socket.on('complaint_status_updated', (payload: SocketComplaintEvent) => {
      if (payload.server_time) {
        lastServerTimeRef.current = payload.server_time;
      }
      callbacksRef.current.onStatusUpdated?.(payload);
    });

    socket.on('sync_state', (payload: SocketSyncEvent) => {
      if (payload.server_time) {
        lastServerTimeRef.current = payload.server_time;
      }
      callbacksRef.current.onSyncState?.(payload);
    });

    socket.on('auth_error', (payload: { error?: string }) => {
      callbacksRef.current.onAuthError?.(
        payload?.error || 'WebSocket authorization error.'
      );
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [token, role]);

  const requestSync = () => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('sync_missed', {
        since: lastServerTimeRef.current,
      });
    }
  };

  return {
    connectionState,
    transportName,
    requestSync,
  };
}
