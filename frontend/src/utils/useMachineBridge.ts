import { useState, useEffect, useRef, useCallback } from 'react';
import { matchesMachineContext, normalizeMachineFields, isMachineReading, MachineContext } from './machineReadings';

export type TargetFormType =
  | 'CORE_TESTING'
  | 'SECONDARY_TESTING'
  | 'PRIMARY_TESTING'
  | 'FINAL_TESTING'
  | 'PT_PRETEST'
  | 'PT_TESTING'
  | 'ALL';

export interface MachineReadingPayload {
  type: 'MACHINE_READING';
  readingId?: string;
  source?: string;
  profileId?: string;
  profileName?: string;
  targetForm: TargetFormType;
  mappedFields: Record<string, string | number>;
  timestamp?: string;
  dataSource?: 'machine_auto' | 'manual';
  metadata?: Record<string, any>;
}

interface UseMachineBridgeOptions {
  targetForm: TargetFormType;
  onReadingReceived?: (reading: MachineReadingPayload) => void;
  wsUrl?: string;
  context?: MachineContext;
}

interface Subscriber {
  targetForm: TargetFormType;
  onReading?: (reading: MachineReadingPayload) => void;
  onStatusChange?: (status: {
    isConnected: boolean;
    activeProfile: string | null;
    lastReadingTime: Date | null;
  }) => void;
}

export const MACHINE_BRIDGE_ENABLED = import.meta.env.VITE_MACHINE_BRIDGE_ENABLED === 'true';
const STORAGE_KEY = 'advent_machine_bridge_autofill';
const DEFAULT_WS_URL = import.meta.env.VITE_MACHINE_BRIDGE_URL || 'ws://localhost:9876';

/**
 * Shared Singleton WebSocket Connection Manager.
 * Ensures that all components in the active browser tab (e.g. sidebar status widget +
 * core testing table) share a SINGLE active WebSocket connection, avoiding duplicate sockets.
 */
class BridgeConnectionManager {
  private static instance: BridgeConnectionManager;
  private ws: WebSocket | null = null;
  private subscribers = new Set<Subscriber>();
  private isConnected = false;
  private activeProfile: string | null = null;
  private lastReadingTime: Date | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private wsUrl = DEFAULT_WS_URL;
  private retryAttempts = 0;
  private lastHeartbeat = 0;
  private seenReadings = new Set<string>();

  static getInstance() {
    return BridgeConnectionManager.instance ||= new BridgeConnectionManager();
  }

  public subscribe(sub: Subscriber): () => void {
    this.subscribers.add(sub);
    sub.onStatusChange?.(this.getStatus());
    if (!this.ws && !this.reconnectTimer) this.connect();
    return () => {
      this.subscribers.delete(sub);
      if (!this.subscribers.size) this.disconnect();
    };
  }

  public configure(url: string) {
    if (this.wsUrl !== url) { this.wsUrl = url; this.reconnect(); }
  }

  public reconnect() {
    if (!MACHINE_BRIDGE_ENABLED) return;
    this.disconnect();
    this.retryAttempts = 0;
    this.connect();
  }

  private scheduleReconnect() {
    if (!MACHINE_BRIDGE_ENABLED || !this.subscribers.size || this.reconnectTimer) return;
    const delay = [5000, 15000, 30000][Math.min(this.retryAttempts++, 2)];
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private fail(socket: WebSocket) {
    if (this.ws !== socket) return;
    this.disconnect();
    this.scheduleReconnect();
  }

  private connect() {
    if (!MACHINE_BRIDGE_ENABLED || !this.subscribers.size || this.ws) return;
    try {
      const url = new URL(this.wsUrl);
      if (!['ws:', 'wss:'].includes(url.protocol)) return;
      const socket = new WebSocket(this.wsUrl);
      this.ws = socket;
      this.connectTimer = setTimeout(() => this.fail(socket), 10000);
      socket.onopen = () => {
        if (this.ws !== socket) return;
        if (this.connectTimer) clearTimeout(this.connectTimer);
        this.connectTimer = null;
        this.isConnected = true;
        this.retryAttempts = 0;
        this.lastHeartbeat = Date.now();
        this.notifyStatus();
        const heartbeat = () => {
          if (this.ws !== socket) return;
          if (Date.now() - this.lastHeartbeat >= 45000) { this.fail(socket); return; }
          try { socket.send(JSON.stringify({ type: 'PING' })); }
          catch { this.fail(socket); return; }
          this.heartbeatTimer = setTimeout(heartbeat, 15000);
        };
        this.heartbeatTimer = setTimeout(heartbeat, 15000);
      };
      socket.onclose = () => this.fail(socket);
      socket.onerror = () => this.fail(socket);
      socket.onmessage = event => {
        if (this.ws !== socket || typeof event.data !== 'string' || event.data.length > 65536) return;
        try {
          const data = JSON.parse(event.data);
          if (data?.type === 'PONG') this.lastHeartbeat = Date.now();
          else if (isMachineReading(data)) {
            this.lastHeartbeat = Date.now();
            this.notifyReading(data);
          }
        } catch {
          // Ignore malformed or unrelated messages without interrupting manual testing.
        }
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private disconnect() {
    for (const timer of [this.reconnectTimer, this.connectTimer, this.heartbeatTimer]) if (timer) clearTimeout(timer);
    this.reconnectTimer = this.connectTimer = this.heartbeatTimer = null;
    const socket = this.ws;
    this.ws = null; // Ignore late events from a replaced socket.
    if (socket) { try { socket.close(); } catch {} }
    this.isConnected = false;
    this.activeProfile = null;
    this.notifyStatus();
  }

  private notifyStatus() {
    const status = this.getStatus();
    this.subscribers.forEach(sub => {
      try { sub.onStatusChange?.(status); } catch (error) { console.error('[Machine Bridge] Status listener failed', error); }
    });
  }

  private notifyReading(reading: MachineReadingPayload) {
    if (!isMachineReading(reading) || reading.metadata?.complete === false) return;
    if (reading.readingId) {
      const key = JSON.stringify([reading.profileId || reading.source || '', reading.targetForm, reading.readingId]);
      if (this.seenReadings.has(key)) return;
      this.seenReadings.add(key);
      if (this.seenReadings.size > 1000) this.seenReadings.delete(this.seenReadings.values().next().value!);
    }
    this.activeProfile = reading.profileName || this.activeProfile;
    this.lastReadingTime = new Date();
    this.notifyStatus();
    const normalized = { ...reading, mappedFields: normalizeMachineFields(reading.mappedFields) };
    this.subscribers.forEach(sub => {
      if (sub.targetForm !== 'ALL' && reading.targetForm !== sub.targetForm) return;
      try { sub.onReading?.(normalized); } catch (error) { console.error('[Machine Bridge] Reading listener failed', error); }
    });
  }

  public getStatus() {
    return { isConnected: this.isConnected, activeProfile: this.activeProfile, lastReadingTime: this.lastReadingTime };
  }
}

/**
 * Hook to connect to the local standalone Advent Machine Link Studio (ws://localhost:9876).
 * Uses a singleton connection so all components on the page share exactly 1 WebSocket.
 * Opt-in through VITE_MACHINE_BRIDGE_ENABLED; disabled mode starts no bridge sockets or retries.
 */
export function useMachineBridge({
  targetForm,
  onReadingReceived,
  wsUrl,
  context,
}: UseMachineBridgeOptions) {
  const manager = BridgeConnectionManager.getInstance();
  const initial = manager.getStatus();

  const [isConnected, setIsConnected] = useState<boolean>(initial.isConnected);
  const [activeProfile, setActiveProfile] = useState<string | null>(initial.activeProfile);
  const [lastReadingTime, setLastReadingTime] = useState<Date | null>(initial.lastReadingTime);
  const [autoFillEnabled, setAutoFillEnabledState] = useState<boolean>(() => {
    if (!MACHINE_BRIDGE_ENABLED) return false;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });

  const onReadingRef = useRef(onReadingReceived);
  onReadingRef.current = onReadingReceived;
  const contextRef = useRef(context);
  contextRef.current = context;
  const enabledRef = useRef(autoFillEnabled);
  enabledRef.current = autoFillEnabled;

  const setAutoFillEnabled = useCallback((enabled: boolean) => {
    if (!MACHINE_BRIDGE_ENABLED) return;
    setAutoFillEnabledState(enabled);
    try {
      localStorage.setItem(STORAGE_KEY, String(enabled));
      window.dispatchEvent(new Event('advent:machine-autofill'));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!MACHINE_BRIDGE_ENABLED) return;
    if (wsUrl) manager.configure(wsUrl);
    const subscriber: Subscriber = {
      targetForm,
      onReading: (reading) => {
        if (enabledRef.current && matchesMachineContext(reading, contextRef.current) && onReadingRef.current) {
          onReadingRef.current(reading);
        }
      },
      onStatusChange: (status) => {
        setIsConnected(status.isConnected);
        setActiveProfile(status.activeProfile);
        setLastReadingTime(status.lastReadingTime);
      },
    };

    return manager.subscribe(subscriber);
  }, [targetForm, wsUrl]);

  useEffect(() => {
    if (!MACHINE_BRIDGE_ENABLED) return;
    const sync = () => { try { setAutoFillEnabledState(localStorage.getItem(STORAGE_KEY) !== 'false'); } catch {} };
    window.addEventListener('advent:machine-autofill', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('advent:machine-autofill', sync); window.removeEventListener('storage', sync); };
  }, []);

  const reconnect = useCallback(() => {
    manager.reconnect();
  }, [manager]);

  return {
    isConnected,
    activeProfile,
    lastReadingTime,
    autoFillEnabled,
    setAutoFillEnabled,
    reconnect,
  };
}

export type ChimeType = 'success' | 'alert' | 'complete' | 'stream_end';

/**
 * Synthesizes a clean hardware audio confirmation chime using Web Audio API.
 * Eliminates external MP3 assets and works instantly on shop-floor browsers.
 * - 'success': Crisp 2-tone melodic capture confirmation.
 * - 'alert': Low warning buzz for out-of-tolerance readings.
 * - 'complete': Full 3-tone ascending chime (C-E-G) when all rows in the form are finished.
 * - 'stream_end': Gentle descending tone when machine stream terminates.
 */
let captureAudioContext: AudioContext | null = null;

export function playCaptureChime(type: ChimeType = 'success') {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!captureAudioContext || captureAudioContext.state === 'closed') captureAudioContext = new AudioCtx();
    const ctx = captureAudioContext!;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;

    if (type === 'complete') {
      // 3-note ascending victory chime: 523Hz (C5) -> 659Hz (E5) -> 784Hz (G5)
      const freqs = [523.25, 659.25, 783.99];
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.onended = () => { osc.disconnect(); gain.disconnect(); };

        const startTime = now + idx * 0.12;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, startTime);
        gain.gain.setValueAtTime(0.14, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.35);
        osc.start(startTime);
        osc.stop(startTime + 0.36);
      });
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };

    if (type === 'success') {
      // Crisp 2-tone melodic confirmation (880 Hz -> 1320 Hz)
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.08);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.start(now);
      osc.stop(now + 0.33);
    } else if (type === 'stream_end') {
      // Gentle descending tone (880 Hz -> 440 Hz) indicating stream stop
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.16);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.31);
    } else {
      // Alert tone
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, now);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.start(now);
      osc.stop(now + 0.41);
    }
  } catch {
    // Fail silently without disrupting user
  }
}
