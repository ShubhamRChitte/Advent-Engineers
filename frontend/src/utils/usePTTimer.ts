import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '@/utils/axiosConfig';

const API_BASE = `/pt-timer`;

interface UsePTTimerOptions {
  transformerId: string;
  orderId: string;
  jobId: string;
  stage: 'pt_pretest' | 'pt';
  testerName: string;
  role: string;
  enabled: boolean; // false = skip timer (e.g. unit already approved/read-only)
}

interface UsePTTimerResult {
  timeLeftMs: number | null;  // null = not started yet
  isOverdue: boolean;
  expectedMinutes: number | null;
  pauseTimer: () => Promise<void>;
  endTimer: () => Promise<void>;
}

export function usePTTimer({
  transformerId,
  orderId,
  jobId,
  stage,
  testerName,
  role,
  enabled
}: UsePTTimerOptions): UsePTTimerResult {
  const [expectedMinutes, setExpectedMinutes] = useState<number | null>(null);
  const [startTime, setStartTime] = useState<Date | null>(null);
  const [accumulatedTimeMs, setAccumulatedTimeMs] = useState<number>(0);
  const [timeLeftMs, setTimeLeftMs] = useState<number | null>(null);

  // Ref to store interval ID for cleanup
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Start / resume timer when enabled ─────────────────────────────────────
  useEffect(() => {
    if (!enabled || !transformerId || !orderId || !stage) return;

    let cancelled = false;

    const startTimer = async () => {
      try {
        const res = await axios.post(
          `${API_BASE}/start`,
          { transformerId, orderId, jobId, stage },
          { withCredentials: true }
        );
        if (res.data.success && !cancelled) {
          const sTime = new Date(
            stage === 'pt_pretest' && res.data.data.lastResumedAt
              ? res.data.data.lastResumedAt
              : res.data.data.startTime
          );
          const accMs = stage === 'pt_pretest' ? (res.data.data.accumulatedTimeMs || 0) : 0;
          const expMin = res.data.data.expectedMinutes;
          setStartTime(sTime);
          setAccumulatedTimeMs(accMs);
          setExpectedMinutes(expMin);
          // Initialise timeLeft immediately
          const expectedMs = expMin * 60 * 1000;
          const elapsed = accMs + Math.max(0, Date.now() - sTime.getTime());
          setTimeLeftMs(expectedMs - elapsed);
        }
      } catch (err) {
        // Timer start failure is silent — never block the tester
        console.warn('[usePTTimer] Could not start timer:', err);
      }
    };

    startTimer();

    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transformerId, stage, enabled]);

  // ── Tick interval — update timeLeftMs every second ────────────────────────
  useEffect(() => {
    if (!startTime || expectedMinutes === null || !enabled) return;

    const expectedMs = expectedMinutes * 60 * 1000;

    intervalRef.current = setInterval(() => {
      const elapsed = accumulatedTimeMs + Math.max(0, Date.now() - startTime.getTime());
      setTimeLeftMs(expectedMs - elapsed);
    }, 1000);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [startTime, accumulatedTimeMs, expectedMinutes, enabled]);

  // ── Pause timer (PT Pretesting Save — preserves cumulative active time) ──
  const pauseTimer = useCallback(async () => {
    if (stage !== 'pt_pretest' || !enabled || !transformerId) return;

    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    try {
      const res = await axios.post(
        `${API_BASE}/pause`,
        { transformerId, stage },
        { withCredentials: true }
      );
      if (res.data?.success && res.data?.data) {
        const totalAcc = res.data.data.accumulatedTimeMs || 0;
        const expMin = res.data.data.expectedMinutes;
        setAccumulatedTimeMs(totalAcc);
        if (typeof expMin === 'number') {
          setTimeLeftMs(expMin * 60 * 1000 - totalAcc);
        }
      }
    } catch (err) {
      console.warn('[usePTTimer] Could not pause timer:', err);
    }
  }, [transformerId, stage, enabled]);

  // ── End timer (called explicitly by parent on submit/approve) ─────────────
  const endTimer = useCallback(async () => {
    if (!transformerId || !stage) return;
    if (stage !== 'pt_pretest' && !enabled) return;

    // Stop the local tick
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    try {
      await axios.post(
        `${API_BASE}/end`,
        { transformerId, stage },
        { withCredentials: true }
      );
    } catch (err) {
      // Silent — never block submission
      console.warn('[usePTTimer] Could not end timer:', err);
    }
  }, [transformerId, stage, enabled]);

  const isOverdue = timeLeftMs !== null && timeLeftMs < 0;

  return { timeLeftMs, isOverdue, expectedMinutes, pauseTimer, endTimer };
}
