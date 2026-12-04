"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  vault as sharedVault,
  type VaultPendingViolationRecord,
} from "@/libs/dexieVault";
import {
  AsyncSyncMutex,
  getNextSyncDelayWithJitter,
} from "@/shared/api/apiQueue";
import type { AnswerValue } from "../domain/dto/SyncBatchDTO";
import {
  useExamWorkspaceStore,
  type WorkspaceAnswerState,
} from "./useExamWorkspaceStore";

const syncMutex = new AsyncSyncMutex();

export interface UseAttemptSyncOptions {
  onAutoSubmitted?: (finalScore?: number) => void;
}

export function useAttemptSyncHook(
  attemptId: string | null,
  options?: UseAttemptSyncOptions,
) {
  const { setSyncStatus, setLock } = useExamWorkspaceStore();
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const isDestroyedRef = useRef(false);
  const onAutoSubmittedRef = useRef(options?.onAutoSubmitted);
  onAutoSubmittedRef.current = options?.onAutoSubmitted;

  // Save answer locally into IndexedDB first (zero-latency offline-first write)
  const recordAnswer = useCallback(
    async (questionId: number, answer: AnswerValue, flagged = false) => {
      if (!attemptId) return;
      await sharedVault.saveAnswer(attemptId, questionId, answer, flagged);
    },
    [attemptId],
  );

  // Rehydrate saved answers from IndexedDB on reload or offline recovery
  const loadLocalAnswers = useCallback(async (): Promise<
    Record<number, WorkspaceAnswerState>
  > => {
    if (!attemptId) return {};
    try {
      const records = await sharedVault.getAllAnswers(attemptId);
      const map: Record<number, WorkspaceAnswerState> = {};
      for (const rec of records) {
        map[rec.questionId] = {
          ans: rec.answer as AnswerValue,
          flag: rec.flagged,
          ts: rec.updatedAt,
        };
      }
      return map;
    } catch {
      return {};
    }
  }, [attemptId]);

  // Queue a violation locally in IndexedDB when server is unreachable
  const queueOfflineViolation = useCallback(
    async (
      eventType: string,
      durationMs?: number,
      details?: Record<string, unknown>,
    ) => {
      if (!attemptId) return;
      try {
        await sharedVault.queueViolation({
          attemptId,
          eventType,
          durationMs,
          details,
        });
      } catch {
        // Ignore IndexedDB storage errors on restricted browsers
      }
    },
    [attemptId],
  );

  // Flush queued offline violations when connectivity returns
  const flushPendingViolations = useCallback(async (): Promise<void> => {
    if (!attemptId) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    let pending: VaultPendingViolationRecord[] = [];
    try {
      pending = await sharedVault.getPendingViolations(attemptId);
    } catch {
      return;
    }
    if (pending.length === 0) return;

    const syncedIds: number[] = [];
    for (const item of pending) {
      try {
        const res = await fetch(`/api/attempts/${attemptId}/violation`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attemptId,
            eventType: item.eventType,
            durationMs: item.durationMs,
            details: {
              ...(item.details ?? {}),
              queuedOfflineAt: new Date(item.createdAt).toISOString(),
            },
          }),
        });
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          if (typeof item.id === "number") {
            syncedIds.push(item.id);
          }
          if (res.ok) {
            const json = await res.json().catch(() => null);
            if (json?.data?.isLocked || json?.data?.status === "LOCKED") {
              setLock(true);
            }
          }
        } else {
          // Stop on 5xx server outage; retry later
          break;
        }
      } catch {
        break;
      }
    }

    if (syncedIds.length > 0) {
      await sharedVault.deletePendingViolations(syncedIds).catch(() => {});
    }
  }, [attemptId, setLock]);

  // Submit attempt: strictly waits for all in-flight syncs to finish and queues if offline
  const submitWithFlush = useCallback(async (): Promise<{
    success: boolean;
    finalScore?: number;
    error?: string;
    queuedOffline?: boolean;
  }> => {
    if (!attemptId) return { success: false, error: "No attempt ID" };

    return await syncMutex.runExclusive(async () => {
      try {
        // Gather ALL local answers so even offline answers are sent atomically on submit
        const allLocal = await sharedVault.getAllAnswers(attemptId);
        const finalAnswers = allLocal.map((u) => ({
          questionId: u.questionId,
          ans: u.answer,
          flag: u.flagged,
          ts: u.updatedAt,
        }));

        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          await sharedVault.markSubmissionPending(
            attemptId,
            "Perangkat sedang offline",
          );
          setSyncStatus("error");
          return {
            success: false,
            queuedOffline: true,
            error:
              "Perangkat sedang offline. Jawaban tersimpan lokal dan akan dikirim otomatis saat koneksi pulih.",
          };
        }

        // Best-effort flush offline violations before finalizing
        await flushPendingViolations();

        const res = await fetch(`/api/attempts/${attemptId}/submit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ finalAnswers }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          // Retry automatically later for 5xx downtime; do not queue permanent 409 already-submitted
          if (res.status >= 500) {
            await sharedVault.markSubmissionPending(
              attemptId,
              data?.error?.message || `HTTP ${res.status}`,
            );
            setSyncStatus("error");
            return {
              success: false,
              queuedOffline: true,
              error:
                data?.error?.message ||
                "Server sedang gangguan. Pengiriman diantrekan otomatis.",
            };
          }
          if (res.status === 409) {
            await sharedVault.clearPendingSubmission(attemptId).catch(() => {});
            return { success: true };
          }
          return {
            success: false,
            error: data?.error?.message || "Failed to submit attempt",
          };
        }

        await sharedVault.markAnswersAsSynced(
          attemptId,
          allLocal.map((u) => u.questionId),
        );
        await sharedVault.clearPendingSubmission(attemptId).catch(() => {});
        setSyncStatus("synced");

        return {
          success: true,
          finalScore: data.data?.finalScore,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Network error";
        await sharedVault.markSubmissionPending(attemptId, message);
        setSyncStatus("error");
        return {
          success: false,
          queuedOffline: true,
          error: message,
        };
      }
    });
  }, [attemptId, flushPendingViolations, setSyncStatus]);

  // Perform background sync of unsynced answers, queued violations, and pending offline submissions
  const flushUnsynced = useCallback(async (): Promise<boolean> => {
    if (!attemptId) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setSyncStatus("error");
      return false;
    }

    const syncedAnswers = await syncMutex.runExclusive(async () => {
      try {
        const unsynced = await sharedVault.getUnsyncedAnswers(attemptId);
        if (unsynced.length > 0) {
          setSyncStatus("syncing");

          const payload = {
            attemptId,
            answers: unsynced.map((u) => ({
              questionId: u.questionId,
              ans: u.answer,
              flag: u.flagged,
              ts: u.updatedAt,
            })),
            syncVersion: 0,
          };

          const res = await fetch(`/api/attempts/${attemptId}/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

          if (!res.ok) {
            setSyncStatus("error");
            return false;
          }

          const data = await res.json();
          if (!data.success) {
            setSyncStatus("error");
            return false;
          }

          await sharedVault.markAnswersAsSynced(
            attemptId,
            unsynced.map((u) => u.questionId),
          );

          if (data.data?.status === "LOCKED") {
            setLock(true);
          }
        }

        await flushPendingViolations();
        setSyncStatus("synced");
        return true;
      } catch {
        setSyncStatus("error");
        return false;
      }
    });

    // If student previously clicked Submit while offline, auto-submit immediately upon reconnect
    if (syncedAnswers) {
      const pendingSub = await sharedVault
        .getPendingSubmission(attemptId)
        .catch(() => undefined);
      if (pendingSub) {
        const subResult = await submitWithFlush();
        if (subResult.success) {
          onAutoSubmittedRef.current?.(subResult.finalScore);
        }
      }
    }

    return syncedAnswers;
  }, [
    attemptId,
    flushPendingViolations,
    setLock,
    setSyncStatus,
    submitWithFlush,
  ]);

  // Set up periodic sync with random jitter (20,000ms - 24,000ms) + immediate online/offline hooks
  useEffect(() => {
    if (!attemptId) return;
    isDestroyedRef.current = false;

    const handleOnline = () => {
      void flushUnsynced();
    };
    const handleOffline = () => {
      setSyncStatus("error");
    };

    if (typeof window !== "undefined") {
      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSyncStatus("error");
      }
    }

    const scheduleNextSync = () => {
      if (isDestroyedRef.current) return;
      const delay = getNextSyncDelayWithJitter(20_000, 4_000);

      timerRef.current = setTimeout(async () => {
        await flushUnsynced();
        scheduleNextSync();
      }, delay);
    };

    scheduleNextSync();

    return () => {
      isDestroyedRef.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleOnline);
        window.removeEventListener("offline", handleOffline);
      }
    };
  }, [attemptId, flushUnsynced, setSyncStatus]);

  return {
    recordAnswer,
    loadLocalAnswers,
    queueOfflineViolation,
    flushUnsynced,
    submitWithFlush,
  };
}
