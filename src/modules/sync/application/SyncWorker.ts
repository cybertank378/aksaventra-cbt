import type {
  PendingOutboundCounts,
  SyncResult,
  SyncWorkerStatus,
} from "../domain/dto/SyncDTO";
import { isMoodleUnreachableError } from "../infrastructure/SyncRepository";
import { type MoodleSyncService, moodleSyncService } from "./MoodleSyncService";

const DEFAULT_SYNC_INTERVAL_MS = 60_000;

function emptyPendingCounts(): PendingOutboundCounts {
  return {
    subjects: 0,
    classes: 0,
    users: 0,
    exams: 0,
    questions: 0,
    submittedAttempts: 0,
  };
}

export class SyncWorkerManager {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isSyncing = false;
  private started = false;
  private intervalMs = DEFAULT_SYNC_INTERVAL_MS;
  private lastSyncedAt: string | null = null;
  private lastOutboundSyncedAt: string | null = null;
  private moodleOnline = true;
  private consecutiveFailures = 0;
  private pendingOutbound: PendingOutboundCounts = emptyPendingCounts();
  private lastResult: SyncResult | null = null;
  private lastError: string | null = null;

  constructor(private readonly syncService: MoodleSyncService) {}

  public start(intervalMs?: number): void {
    if (this.started || process.env.NODE_ENV === "test") {
      return;
    }

    const configured = Number(process.env.MOODLE_SYNC_INTERVAL_MS);
    this.intervalMs =
      intervalMs ??
      (Number.isFinite(configured) && configured >= 5_000
        ? configured
        : DEFAULT_SYNC_INTERVAL_MS);

    this.started = true;

    // Initial sync shortly after server boot
    setTimeout(() => {
      void this.runOnce();
    }, 2_000);

    // Periodic background sync (offline-first recovery + master data refresh)
    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);

    if (typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.started = false;
  }

  public async runOnce(): Promise<SyncResult> {
    if (this.isSyncing) {
      return (
        this.lastResult ?? {
          success: true,
          counts: {
            courses: 0,
            classes: 0,
            students: 0,
            exams: 0,
            questions: 0,
          },
          syncedAt: new Date().toISOString(),
          errors: ["Sync already in progress"],
        }
      );
    }

    this.isSyncing = true;
    try {
      // 1. Offline-first outbound recovery: flush queued local master data and submitted attempts to Moodle
      if (typeof this.syncService.pushPendingLocalToMoodle === "function") {
        try {
          await this.syncService.pushPendingLocalToMoodle();
        } catch {
          // Outbound push must never block inbound pull or crash worker during Moodle downtime
        }
      }

      // 2. Inbound master data refresh from Moodle
      const result = await this.syncService.pullAllFromMoodle();
      const unreachable = result.errors.some((e) =>
        isMoodleUnreachableError(e),
      );

      this.lastResult = result;
      this.lastSyncedAt = result.syncedAt;
      this.lastError =
        result.errors.length > 0 ? result.errors.join("; ") : null;

      if (unreachable) {
        this.moodleOnline = false;
        this.consecutiveFailures += 1;
      } else {
        this.moodleOnline = true;
        this.consecutiveFailures = 0;
        this.lastOutboundSyncedAt = result.syncedAt;
      }

      // 3. Refresh pending outbound counts and retry any newly unblocked attempts if Moodle is online
      if (typeof this.syncService.getPendingOutboundCounts === "function") {
        this.pendingOutbound = await this.syncService
          .getPendingOutboundCounts()
          .catch(() => this.pendingOutbound);
      }

      if (
        this.moodleOnline &&
        this.pendingOutbound.submittedAttempts > 0 &&
        typeof this.syncService.pushPendingAttemptsToMoodle === "function"
      ) {
        const retry = await this.syncService
          .pushPendingAttemptsToMoodle()
          .catch(() => ({ synced: 0, failed: 0, offline: false }));
        if (
          retry.synced > 0 &&
          typeof this.syncService.getPendingOutboundCounts === "function"
        ) {
          this.pendingOutbound = await this.syncService
            .getPendingOutboundCounts()
            .catch(() => this.pendingOutbound);
        }
      }

      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sync worker failed";
      this.lastError = msg;
      this.moodleOnline = !isMoodleUnreachableError(msg);
      this.consecutiveFailures += 1;

      if (typeof this.syncService.getPendingOutboundCounts === "function") {
        this.pendingOutbound = await this.syncService
          .getPendingOutboundCounts()
          .catch(() => this.pendingOutbound);
      }

      const failResult: SyncResult = {
        success: false,
        counts: { courses: 0, classes: 0, students: 0, exams: 0, questions: 0 },
        syncedAt: new Date().toISOString(),
        errors: [msg],
      };
      this.lastResult = failResult;
      return failResult;
    } finally {
      this.isSyncing = false;
    }
  }

  public getStatus(): SyncWorkerStatus {
    return {
      started: this.started,
      isSyncing: this.isSyncing,
      intervalMs: this.intervalMs,
      lastSyncedAt: this.lastSyncedAt,
      lastOutboundSyncedAt: this.lastOutboundSyncedAt,
      moodleOnline: this.moodleOnline,
      consecutiveFailures: this.consecutiveFailures,
      pendingOutbound: { ...this.pendingOutbound },
      lastResult: this.lastResult,
      lastError: this.lastError,
    };
  }
}

const globalForSync = globalThis as unknown as {
  __aksaventraSyncWorker?: SyncWorkerManager;
};

export const syncWorker =
  globalForSync.__aksaventraSyncWorker ??
  new SyncWorkerManager(moodleSyncService);

if (process.env.NODE_ENV !== "production") {
  globalForSync.__aksaventraSyncWorker = syncWorker;
}

export function ensureSyncWorkerStarted(): void {
  syncWorker.start();
}
