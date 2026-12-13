import { useState, useEffect, useRef, useCallback } from 'react';
import { matchesMachineContext, normalizeMachineFields, MachineContext } from './machineReadings';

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
  private subscribers: Set<Subscriber> = new Set();
  private isConnected: boolean = false;
  private activeProfile: string | null = null;
  private lastReadingTime: Date | null = null;
  private reconnectTimer: any = null;
  private wsUrl: string = DEFAULT_WS_URL;
  private retryAttempts: number = 0;
  private readonly maxAutoRetries: number = 3;
  private seenReadings = new Set<string>();

  static getInstance(): BridgeConnectionManager {
    if (!BridgeConnectionManager.instance) {
      BridgeConnectionManager.instance = new BridgeConnectionManager();
    }
    return BridgeConnectionManager.instance;
  }

  public subscribe(sub: Subscriber): () => void {
    this.subscribers.add(sub);

    // Immediately inform new subscriber of current connection state
    sub.onStatusChange?.({
      isConnected: this.isConnected,
      activeProfile: this.activeProfile,
      lastReadingTime: this.lastReadingTime,
    });

    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connect();
    }

    return () => {
      this.subscribers.delete(sub);
      if (this.subscribers.size === 0) {
        this.disconnect();
      }
    };
  }

  public configure(url: string) {
    if (this.wsUrl !== url) { this.wsUrl = url; this.reconnect(); }
  }

  public reconnect() {
    clearTimeout(this.reconnectTimer);
    this.retryAttempts = 0;
    this.isConnected = false;
    this.activeProfile = null;
    this.notifyStatus();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    console.info('%c[Machine Bridge]%c Probing connection to :9876...', 'color: #003a70; font-weight: bold;', 'color: #64748b;');
    this.connect();
  }

  private connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const socket = new WebSocket(this.wsUrl);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.isConnected = true;
        this.retryAttempts = 0;
        console.info('%c[Machine Bridge]%c Connected to local bridge on :9876', 'color: #059669; font-weight: bold;', 'color: #065f46;');
        this.notifyStatus();
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        this.isConnected = false;
        this.activeProfile = null;
        this.notifyStatus();
        this.ws = null;

        if (this.subscribers.size > 0) {
          clearTimeout(this.reconnectTimer);
          this.retryAttempts = Math.min(this.retryAttempts + 1, this.maxAutoRetries);
          this.reconnectTimer = setTimeout(() => this.connect(), [5000, 15000, 30000][this.retryAttempts - 1]);
        }
      };

      socket.onerror = () => {
        if (this.ws !== socket) return;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try { this.ws.close(); } catch {}
        }
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        try {
          const data = JSON.parse(event.data);
          if (data && data.type === 'MACHINE_READING' && data.mappedFields && !Array.isArray(data.mappedFields)) {
            const reading = data as MachineReadingPayload;
            if (reading.profileName) {
              this.activeProfile = reading.profileName;
            }
            this.lastReadingTime = new Date();
            this.notifyStatus();
            this.notifyReading(reading);
          }
        } catch {
          // Ignore non-JSON or unrelated messages
        }
      };
    } catch {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.connect(), 30000);
    }
  }

  private disconnect() {
    clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.isConnected = false;
    this.activeProfile = null;
  }

  private notifyStatus() {
    const status = {
      isConnected: this.isConnected,
      activeProfile: this.activeProfile,
      lastReadingTime: this.lastReadingTime,
    };
    this.subscribers.forEach((sub) => sub.onStatusChange?.(status));
  }

  private notifyReading(reading: MachineReadingPayload) {
    if (reading.metadata?.complete === false) return;
    if (reading.readingId) {
      if (this.seenReadings.has(reading.readingId)) return;
      this.seenReadings.add(reading.readingId);
      if (this.seenReadings.size > 1000) this.seenReadings.delete(this.seenReadings.values().next().value!);
    }
    const normalized = { ...reading, mappedFields: normalizeMachineFields(reading.mappedFields) };
    this.subscribers.forEach(sub => {
      if (sub.targetForm === 'ALL' || reading.targetForm === sub.targetForm) sub.onReading?.(normalized);
    });
  }

  public getStatus() {
    return {
      isConnected: this.isConnected,
      activeProfile: this.activeProfile,
      lastReadingTime: this.lastReadingTime,
    };
  }
}

/**
 * Hook to connect to the local standalone Advent Machine Link Studio (ws://localhost:9876).
 * Uses a singleton connection so all components on the page share exactly 1 WebSocket.
 * Safely fails and remains dormant if the bridge is not running.
 * Zero impact on normal manual operations.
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
    setAutoFillEnabledState(enabled);
    try {
      localStorage.setItem(STORAGE_KEY, String(enabled));
      window.dispatchEvent(new Event('advent:machine-autofill'));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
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
    const sync = () => setAutoFillEnabledState(localStorage.getItem(STORAGE_KEY) !== 'false');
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
export function playCaptureChime(type: ChimeType = 'success') {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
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
