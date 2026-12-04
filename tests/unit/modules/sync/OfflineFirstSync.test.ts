import "fake-indexeddb/auto";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { DexieAttemptVault } from "@/libs/dexieVault";
import { SubmitAttemptUseCase } from "@/modules/attempts/application/usecases/SubmitAttemptUseCase";
import { AnswerRecordEntity } from "@/modules/attempts/domain/entities/AnswerRecordEntity";
import { AttemptSessionEntity } from "@/modules/attempts/domain/entities/AttemptSessionEntity";
import type { AttemptRepositoryInterface } from "@/modules/attempts/domain/interfaces/AttemptRepositoryInterface";
import type { ExamRepositoryInterface } from "@/modules/exams/domain/interfaces/ExamRepositoryInterface";
import type { MoodleSyncService } from "@/modules/sync/application/MoodleSyncService";
import { SyncWorkerManager } from "@/modules/sync/application/SyncWorker";
import {
  isMoodleUnreachableError,
  SyncRepository,
} from "@/modules/sync/infrastructure/SyncRepository";

describe("Offline-First Then Online Auto-Sync", () => {
  describe("Layer 1: Client DexieAttemptVault offline persistence", () => {
    it("persists exam snapshots, answers, queued violations, and pending submissions for offline recovery", async () => {
      const dbName = `TestOfflineVault_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const testVault = new DexieAttemptVault(dbName);

      await testVault.saveExamSnapshot("exam-101", {
        examId: "exam-101",
        title: "Ujian Matematika",
        questions: [
          { slot: 1, questionId: 501, type: "multichoice", stemHtml: "2+2?" },
        ],
      });

      const restoredSnapshot = await testVault.getExamSnapshot<{
        examId: string;
        title: string;
        questions: Array<{ questionId: number }>;
      }>("exam-101");
      expect(restoredSnapshot?.title).toBe("Ujian Matematika");
      expect(restoredSnapshot?.questions).toHaveLength(1);

      await testVault.saveAnswer("att-1", 501, "B", false);
      await testVault.saveAnswer("att-1", 502, "A", true);
      expect(await testVault.getUnsyncedAnswers("att-1")).toHaveLength(2);

      await testVault.markAnswersAsSynced("att-1", [501]);
      const remainingUnsynced = await testVault.getUnsyncedAnswers("att-1");
      expect(remainingUnsynced).toHaveLength(1);
      expect(remainingUnsynced[0]?.questionId).toBe(502);

      const vId = await testVault.queueViolation({
        attemptId: "att-1",
        eventType: "TAB_BLUR",
        durationMs: 3000,
        details: { summary: "Pindah aplikasi saat offline" },
      });
      const queuedViolations = await testVault.getPendingViolations("att-1");
      expect(queuedViolations).toHaveLength(1);
      expect(queuedViolations[0]?.eventType).toBe("TAB_BLUR");

      await testVault.deletePendingViolations([vId]);
      expect(await testVault.getPendingViolations("att-1")).toHaveLength(0);

      await testVault.markSubmissionPending(
        "att-1",
        "Perangkat sedang offline",
      );
      const pendingSub = await testVault.getPendingSubmission("att-1");
      expect(pendingSub?.attemptId).toBe("att-1");
      expect(pendingSub?.lastError).toBe("Perangkat sedang offline");

      await testVault.clearAttempt("att-1");
      expect(await testVault.getAllAnswers("att-1")).toHaveLength(0);
      expect(await testVault.getPendingSubmission("att-1")).toBeUndefined();

      await testVault.delete();
    });
  });

  describe("Layer 2: Server-to-Moodle Offline-First Auto-Sync", () => {
    it("detects Moodle downtime and unreachable network errors reliably", () => {
      expect(
        isMoodleUnreachableError(
          "Moodle fetch failed (http://moodle:8080): ECONNREFUSED",
        ),
      ).toBe(true);
      expect(isMoodleUnreachableError("HTTP error! status: 503")).toBe(true);
      expect(isMoodleUnreachableError("TimeoutError: request timed out")).toBe(
        true,
      );
      expect(isMoodleUnreachableError("Invalid question payload")).toBe(false);
    });

    it("keeps syncedToMoodle=false during Moodle downtime and syncs attempt + violations automatically when Moodle returns online", async () => {
      const attemptRecord = {
        id: "att-offline-1",
        moodleAttemptId: null,
        examId: "exam-1",
        userId: "user-1",
        status: "SUBMITTED",
        startedAt: new Date("2026-12-04T01:00:00.000Z"),
        finishedAt: new Date("2026-12-04T01:45:00.000Z"),
        updatedAt: new Date("2026-12-04T01:45:00.000Z"),
        extraTimeSeconds: 0,
        strikeCount: 1,
        deviceHash: "dev-hash-1",
        ipAddress: "10.0.0.5",
        questionOrder: [10, 11],
        answersJson: { "10": { ans: "A", flag: false, ts: 1 } },
        syncVersion: 3,
        finalScore: 87.5,
        syncedToMoodle: false,
        exam: {
          id: "exam-1",
          moodleCbtId: 42,
          title: "PTS Fisika",
          courseName: "Fisika",
          durationSeconds: 3600,
          maxStrikes: 3,
          activeToken: "ABC123",
          timeOpen: new Date("2026-12-04T00:00:00.000Z"),
          timeClose: new Date("2026-12-04T05:00:00.000Z"),
        },
        user: {
          id: "user-1",
          moodleUserId: 108,
          username: "siswa01",
          fullName: "Budi Santoso",
          role: "STUDENT",
          classGroupId: null,
          isActive: true,
        },
        violationLogs: [
          {
            eventType: "AI_USAGE_DETECTED",
            details: { provider: "ChatGPT" },
            createdAt: new Date("2026-12-04T01:20:00.000Z"),
          },
        ],
      };

      const attemptUpdateMock = vi.fn().mockResolvedValue(undefined);
      const mockDb = {
        attempt: {
          findMany: vi.fn().mockResolvedValue([attemptRecord]),
          update: attemptUpdateMock,
        },
      } as unknown as PrismaClient;

      // Phase 1: Moodle is DOWN
      const offlineCaller = vi
        .fn()
        .mockRejectedValue(
          new Error("Moodle fetch failed (http://moodle): ECONNREFUSED"),
        );
      const offlineRepo = new SyncRepository(mockDb, offlineCaller);
      const offlineRes = await offlineRepo.pushPendingAttemptsToMoodle();

      expect(offlineRes).toEqual({ synced: 0, failed: 1, offline: true });
      expect(attemptUpdateMock).not.toHaveBeenCalled();

      // Phase 2: Moodle comes BACK ONLINE
      const onlineCaller = vi.fn().mockResolvedValue({
        success: true,
        message: "OK",
        record_id: 777,
        data_json: JSON.stringify({ success: true, attempt_id: 777 }),
      });
      const onlineRepo = new SyncRepository(mockDb, onlineCaller);
      const onlineRes = await onlineRepo.pushPendingAttemptsToMoodle();

      expect(onlineRes).toEqual({ synced: 1, failed: 0, offline: false });
      expect(onlineCaller).toHaveBeenCalledWith(
        "mod_cbt_sync_master",
        expect.objectContaining({
          action: "push_attempt_result",
        }),
      );
      const pushedPayload = JSON.parse(
        (onlineCaller.mock.calls[0]?.[1] as { payload: string }).payload,
      );
      expect(pushedPayload.moodle_cbt_id).toBe(42);
      expect(pushedPayload.moodle_user_id).toBe(108);
      expect(pushedPayload.sumgrades).toBe(87.5);
      expect(pushedPayload.violation_logs).toHaveLength(1);
      expect(pushedPayload.violation_logs[0].event_type).toBe(
        "AI_USAGE_DETECTED",
      );

      expect(attemptUpdateMock).toHaveBeenCalledWith({
        where: { id: "att-offline-1" },
        data: { syncedToMoodle: true, moodleAttemptId: 777 },
      });
    });

    it("SyncWorker runs outbound recovery before inbound pull and flips moodleOnline false -> true on recovery", async () => {
      const callOrder: string[] = [];
      let isMoodleBackOnline = false;

      const mockSyncService = {
        pushPendingLocalToMoodle: vi.fn().mockImplementation(async () => {
          callOrder.push("push");
        }),
        pullAllFromMoodle: vi.fn().mockImplementation(async () => {
          callOrder.push("pull");
          if (!isMoodleBackOnline) {
            return {
              success: false,
              counts: {
                courses: 0,
                classes: 0,
                students: 0,
                exams: 0,
                questions: 0,
              },
              syncedAt: new Date().toISOString(),
              errors: ["Moodle fetch failed (http://moodle): ECONNREFUSED"],
            };
          }
          return {
            success: true,
            counts: {
              courses: 1,
              classes: 1,
              students: 2,
              exams: 2,
              questions: 10,
            },
            syncedAt: new Date().toISOString(),
            errors: [],
          };
        }),
        getPendingOutboundCounts: vi.fn().mockImplementation(async () => ({
          subjects: 0,
          classes: 0,
          users: 0,
          exams: 0,
          questions: 0,
          submittedAttempts: isMoodleBackOnline ? 0 : 3,
        })),
        pushPendingAttemptsToMoodle: vi.fn().mockResolvedValue({
          synced: 0,
          failed: 0,
          offline: false,
        }),
      } as unknown as MoodleSyncService;

      const worker = new SyncWorkerManager(mockSyncService);

      // Tick 1: Moodle offline
      const downResult = await worker.runOnce();
      expect(downResult.success).toBe(false);
      expect(callOrder).toEqual(["push", "pull"]);
      const downStatus = worker.getStatus();
      expect(downStatus.moodleOnline).toBe(false);
      expect(downStatus.consecutiveFailures).toBe(1);
      expect(downStatus.pendingOutbound?.submittedAttempts).toBe(3);

      // Tick 2: Moodle recovers online
      isMoodleBackOnline = true;
      const recoveredResult = await worker.runOnce();
      expect(recoveredResult.success).toBe(true);
      expect(callOrder).toEqual(["push", "pull", "push", "pull"]);
      const upStatus = worker.getStatus();
      expect(upStatus.moodleOnline).toBe(true);
      expect(upStatus.consecutiveFailures).toBe(0);
      expect(upStatus.pendingOutbound?.submittedAttempts).toBe(0);
      expect(upStatus.lastOutboundSyncedAt).toBeTruthy();
    });

    it("SubmitAttemptUseCase succeeds locally even if background Moodle push fails during downtime", async () => {
      const attempt = new AttemptSessionEntity({
        id: "att-submit-offline",
        examId: "exam-1",
        userId: "user-1",
        status: "IN_PROGRESS",
        startedAt: new Date(),
        extraTimeSeconds: 0,
        strikeCount: 0,
        maxStrikes: 3,
        deviceHash: "dev-1",
        ipAddress: "127.0.0.1",
        questionOrder: [1],
        answers: new Map([
          [
            1,
            new AnswerRecordEntity({
              questionId: 1,
              answer: "A",
              flagged: false,
              updatedAt: 1000,
            }),
          ],
        ]),
        syncVersion: 1,
        syncedToMoodle: false,
        lastHeartbeatAt: new Date(),
      });

      const attemptRepo = {
        findById: vi.fn().mockResolvedValue(attempt),
        submitAttempt: vi.fn().mockResolvedValue(undefined),
      } as unknown as AttemptRepositoryInterface;

      const examRepo = {
        getAnswerKeys: vi.fn().mockResolvedValue({ "1": "A" }),
        findById: vi.fn().mockResolvedValue(null),
      } as unknown as ExamRepositoryInterface;

      const failingMoodlePush = vi
        .fn()
        .mockRejectedValue(new Error("Moodle fetch failed: ECONNREFUSED"));

      const useCase = new SubmitAttemptUseCase(
        attemptRepo,
        examRepo,
        failingMoodlePush,
      );

      const res = await useCase.execute({ attemptId: "att-submit-offline" });

      expect(res.isSuccess).toBe(true);
      expect(res.value.finalScore).toBe(100);
      expect(res.value.syncedToMoodle).toBe(false);
      expect(failingMoodlePush).toHaveBeenCalledTimes(1);
    });
  });
});
