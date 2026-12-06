import { useState } from "react";
import { apiRequest } from "@/shared/api/apiRequest";
import { unwrapApiResponse } from "@/shared/api/unwrapApiResponse";
import type {
  OutboundSyncResult,
  PushableSyncEntity,
  SyncEntityType,
  SyncResult,
  SyncWorkerStatus,
} from "../domain/dto/SyncDTO";

export function useSyncApi() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getStatus = async (): Promise<SyncWorkerStatus> => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiRequest<SyncWorkerStatus>("/api/sync");
      return unwrapApiResponse(response);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Gagal mengambil status sync";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const triggerPull = async (
    entity: SyncEntityType = "all",
  ): Promise<SyncResult> => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiRequest<SyncResult>("/api/sync", {
        method: "POST",
        body: { mode: "pull", entity },
        timeoutMs: 90_000,
      });
      return unwrapApiResponse(response);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Sinkronisasi Moodle gagal";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const pushEntity = async (
    entity: PushableSyncEntity,
    id: string,
  ): Promise<OutboundSyncResult> => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiRequest<OutboundSyncResult>("/api/sync", {
        method: "POST",
        body: { mode: "push", entity, id },
      });
      return unwrapApiResponse(response);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Push entitas ke Moodle gagal";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const pollUntilSyncCompletes = async (): Promise<SyncResult> => {
    const maxAttempts = 200; // Up to ~8 minutes via lightweight 2.5s status polls
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      const statusResp = await apiRequest<SyncWorkerStatus>("/api/sync", {
        timeoutMs: 15_000,
      });
      const status = unwrapApiResponse(statusResp);
      if (!status.isSyncing) {
        if (status.lastResult) {
          return status.lastResult;
        }
        return {
          success: !status.lastError,
          counts: {
            courses: 0,
            classes: 0,
            students: 0,
            exams: 0,
            questions: 0,
          },
          syncedAt: status.lastSyncedAt ?? new Date().toISOString(),
          errors: status.lastError ? [status.lastError] : [],
        };
      }
    }
    throw new Error(
      "Sinkronisasi masih berjalan di latar belakang, silakan muat ulang halaman beberapa saat lagi.",
    );
  };

  const syncAll = async (): Promise<SyncResult> => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiRequest<SyncResult>("/api/sync", {
        method: "POST",
        body: { mode: "full" },
        timeoutMs: 90_000,
      });
      const unwrapped = unwrapApiResponse(response);
      if (
        unwrapped.queued ||
        unwrapped.errors?.includes("Sync already in progress")
      ) {
        return await pollUntilSyncCompletes();
      }
      return unwrapped;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Sinkronisasi penuh gagal";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    getStatus,
    syncAll,
    triggerPull,
    pushEntity,
    isLoading,
    error,
  };
}
