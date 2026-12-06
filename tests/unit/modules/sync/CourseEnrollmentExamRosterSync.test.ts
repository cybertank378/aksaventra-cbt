import type { PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  resolveMoodleBaseUrl,
  resolveMoodleToken,
  resolveMoodleWsEndpoint,
} from "@/libs/moodleClient";
import { StartAttemptUseCase } from "@/modules/attempts/application/usecases/StartAttemptUseCase";
import { AttemptSessionEntity } from "@/modules/attempts/domain/entities/AttemptSessionEntity";
import type { AttemptRepositoryInterface } from "@/modules/attempts/domain/interfaces/AttemptRepositoryInterface";
import { ExamEntity } from "@/modules/exams/domain/entities/ExamEntity";
import { QuestionItemEntity } from "@/modules/exams/domain/entities/QuestionItemEntity";
import type { ExamRepositoryInterface } from "@/modules/exams/domain/interfaces/ExamRepositoryInterface";
import { ExamRepository } from "@/modules/exams/infrastructure/ExamRepository";
import { ParticipantMonitorEntity } from "@/modules/proctor/domain/entities/ParticipantMonitorEntity";
import { MoodleSyncService } from "@/modules/sync/application/MoodleSyncService";

describe("Moodle Course Enrollment -> Exam Participants Roster Sync", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("syncs Moodle course-enrolled students into Exam Attempt roster, ignores teachers, and removes unenrolled unbound placeholders", async () => {
    const storedUsers = [
      {
        id: "stu-uuid-1",
        moodleUserId: 201,
        username: "siswa9a_01",
        fullName: "Andi Pratama",
        role: "STUDENT" as const,
        passwordHash: "",
        classGroupId: null,
        className: "Kelas 9A",
        roomCode: null as string | null,
        isActive: true,
      },
      {
        id: "stu-uuid-2",
        moodleUserId: 202,
        username: "siswa9a_02",
        fullName: "Siti Aminah",
        role: "STUDENT" as const,
        passwordHash: "",
        classGroupId: null,
        className: "Kelas 9A",
        roomCode: null as string | null,
        isActive: true,
      },
      {
        id: "tch-uuid-1",
        moodleUserId: 301,
        username: "guru_mtk",
        fullName: "Pak Budi",
        role: "TEACHER" as const,
        passwordHash: "",
        classGroupId: null,
        className: null,
        roomCode: null,
        isActive: true,
      },
    ];

    const storedAttempts: Array<{
      id: string;
      examId: string;
      userId: string;
      status: "IN_PROGRESS" | "SUBMITTED";
      deviceHash: string;
      ipAddress: string;
      syncVersion: number;
      finishedAt: Date | null;
    }> = [];

    const db = {
      courseCategory: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      subject: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "sub-1", moodleCourseId: 101, name: "Matematika Kelas 9" },
          ]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "sub-1" }),
        update: vi.fn().mockResolvedValue({ id: "sub-1" }),
      },
      classGroup: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: {
        findMany: vi.fn(
          async ({ where }: { where?: { role?: string } } = {}) =>
            where?.role
              ? storedUsers.filter((u) => u.role === where.role)
              : storedUsers,
        ),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(),
        update: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: { roomCode?: string };
          }) => {
            const target = storedUsers.find((u) => u.id === where.id);
            if (target && data.roomCode !== undefined) {
              target.roomCode = data.roomCode;
            }
            return target;
          },
        ),
      },
      exam: {
        findUnique: vi.fn().mockResolvedValue({
          id: "exam-mtk-9",
          moodleCbtId: 500010,
          courseName: "Matematika Kelas 9",
          durationSeconds: 5400,
          maxStrikes: 3,
          activeToken: "MTK999",
        }),
        create: vi.fn().mockResolvedValue({ id: "exam-mtk-9" }),
        update: vi.fn().mockResolvedValue({ id: "exam-mtk-9" }),
      },
      question: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      attempt: {
        findMany: vi.fn(async ({ where }: { where: { examId: string } }) =>
          storedAttempts.filter((a) => a.examId === where.examId),
        ),
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{
              examId: string;
              userId: string;
              status: "IN_PROGRESS";
              deviceHash: string;
              ipAddress: string;
            }>;
          }) => {
            for (const row of data) {
              if (
                !storedAttempts.some(
                  (a) => a.examId === row.examId && a.userId === row.userId,
                )
              ) {
                storedAttempts.push({
                  id: `att-${storedAttempts.length + 1}`,
                  examId: row.examId,
                  userId: row.userId,
                  status: row.status,
                  deviceHash: row.deviceHash,
                  ipAddress: row.ipAddress,
                  syncVersion: 0,
                  finishedAt: null,
                });
              }
            }
            return { count: data.length };
          },
        ),
        deleteMany: vi.fn(
          async ({ where }: { where: { id: { in: string[] } } }) => {
            const removeSet = new Set(where.id.in);
            const before = storedAttempts.length;
            for (let i = storedAttempts.length - 1; i >= 0; i--) {
              if (removeSet.has(storedAttempts[i]?.id ?? "")) {
                storedAttempts.splice(i, 1);
              }
            }
            return { count: before - storedAttempts.length };
          },
        ),
      },
    };

    let enrolledOnMoodle = [201, 202, 301]; // 301 is TEACHER and must be excluded from test-takers
    const callMoodle = vi.fn().mockImplementation(async () => ({
      success: true,
      message: "ok",
      data_json: JSON.stringify({
        courses: [
          {
            id: 101,
            name: "Matematika Kelas 9",
            enrolled_user_ids: enrolledOnMoodle,
          },
        ],
        classes: [],
        students: [],
        exams: [
          {
            id: 500010,
            course_id: 101,
            course_name: "Matematika Kelas 9",
            title: "PAS Matematika Kelas 9",
            source_type: "quiz",
            moodle_quiz_id: 10,
            time_open: 1794700000,
            time_close: 1794786400,
            duration_seconds: 5400,
            max_strikes: 3,
            enrolled_user_ids: enrolledOnMoodle,
            roster: [
              { user_id: 201, room_code: "LAB-02", seat_number: "A-01" },
            ],
          },
        ],
        questions: [],
      }),
    }));

    const syncService = new MoodleSyncService(
      db as unknown as PrismaClient,
      callMoodle,
    );

    const firstSync = await syncService.pullAllFromMoodle();
    expect(firstSync.success).toBe(true);
    expect(storedAttempts.map((a) => a.userId)).toEqual([
      "stu-uuid-1",
      "stu-uuid-2",
    ]);
    expect(storedAttempts.every((a) => a.deviceHash === "unbound")).toBe(true);
    expect(storedUsers[0]?.roomCode).toContain("LAB-02");
    expect(storedUsers[0]?.roomCode).toContain("A-01");

    // Student 1 starts the exam (binds deviceHash), while Student 2 is unenrolled from the course in Moodle
    if (storedAttempts[0]) {
      storedAttempts[0].deviceHash = "bound-device-sha256";
    }
    enrolledOnMoodle = [];

    const secondSync = await syncService.pullAllFromMoodle();
    expect(secondSync.success).toBe(true);
    // Unbound Student 2 is removed after unenrollment, while active Student 1 attempt is safely preserved
    expect(storedAttempts.map((a) => a.userId)).toEqual(["stu-uuid-1"]);
  });

  it("falls back to core_enrol_get_enrolled_users when remote Moodle runs an older mod_cbt without enrolled_user_ids", async () => {
    const createdUsers: Array<{
      id: string;
      moodleUserId: number;
      username: string;
      className: string | null;
      role: string;
      roomCode: string | null;
      isActive: boolean;
    }> = [];
    const createdAttempts: Array<{ examId: string; userId: string }> = [];

    const db = {
      courseCategory: { findMany: vi.fn().mockResolvedValue([]) },
      subject: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "sub-ipa-8" }),
      },
      classGroup: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: {
        findMany: vi.fn(async () => createdUsers),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              moodleUserId: number;
              username: string;
              className: string | null;
              role: string;
            };
          }) => {
            const rec = {
              id: `stu-${createdUsers.length + 1}`,
              moodleUserId: data.moodleUserId,
              username: data.username,
              className: data.className,
              role: data.role,
              roomCode: null,
              isActive: true,
            };
            createdUsers.push(rec);
            return rec;
          },
        ),
        update: vi.fn(),
      },
      exam: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "exam-ipa-8" }),
        update: vi.fn().mockResolvedValue({ id: "exam-ipa-8" }),
      },
      question: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      attempt: {
        findMany: vi.fn().mockResolvedValue([]),
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{ examId: string; userId: string }>;
          }) => {
            createdAttempts.push(...data);
            return { count: data.length };
          },
        ),
      },
    };

    const callMoodle = vi.fn().mockImplementation(async (fn) => {
      if (fn === "mod_cbt_sync_master") {
        return {
          success: true,
          message: "ok",
          data_json: JSON.stringify({
            courses: [{ id: 55, name: "IPA Kelas 8" }],
            classes: [],
            students: [],
            exams: [
              {
                id: 500055,
                course_id: 55,
                course_name: "IPA Kelas 8",
                title: "Quiz IPA Bab 1",
                source_type: "quiz",
                moodle_quiz_id: 55,
                time_open: 1794700000,
                time_close: 1794786400,
                duration_seconds: 3600,
                max_strikes: 3,
              },
            ],
            questions: [],
          }),
        };
      }
      if (fn === "core_enrol_get_enrolled_users") {
        return [
          {
            id: 401,
            username: "siswa8b_01",
            fullname: "Rina Kartika",
            roles: [{ shortname: "student" }],
            groups: [{ id: 1, name: "Kelas 8B" }],
          },
          {
            id: 402,
            username: "guru_ipa",
            fullname: "Bu Dewi",
            roles: [{ shortname: "editingteacher" }],
            groups: [],
          },
        ];
      }
      return {};
    });

    const syncService = new MoodleSyncService(
      db as unknown as PrismaClient,
      callMoodle,
    );
    const res = await syncService.pullAllFromMoodle();

    expect(res.success).toBe(true);
    expect(createdUsers).toHaveLength(1);
    expect(createdUsers[0]).toMatchObject({
      moodleUserId: 401,
      username: "siswa8b_01",
      className: "Kelas 8B",
    });
    expect(createdAttempts).toEqual([
      expect.objectContaining({ examId: "exam-ipa-8", userId: "stu-1" }),
    ]);
  });

  it("handles unbound pre-enrolled roster entries accurately across Student Lobby, Proctor Monitor, and StartAttemptUseCase", async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    const now = new Date();

    // 1. Proctor Monitor: unbound student is NOT marked online and retains full exam duration
    const unboundMonitor = new ParticipantMonitorEntity({
      attemptId: "att-unbound-1",
      userId: "stu-1",
      username: "siswa01",
      fullName: "Andi",
      status: "IN_PROGRESS",
      deviceHash: "unbound",
      ipAddress: "0.0.0.0",
      answeredCount: 0,
      totalQuestions: 0,
      strikeCount: 0,
      maxStrikes: 3,
      durationSeconds: 5400,
      extraTimeSeconds: 0,
      startedAt: twoDaysAgo,
      lastHeartbeatAt: now,
    });
    expect(unboundMonitor.isOnline(now)).toBe(false);
    expect(unboundMonitor.calculateRemainingSeconds(now)).toBe(5400);

    // 2. Student Lobby: filters out exams assigned to other classes (_count.attempts > 0) and shows attempt=null for unbound roster
    const lobbyRepo = new ExamRepository({
      exam: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "exam-my-course",
            moodleCbtId: 10,
            title: "PAS Matematika Kelas 9",
            courseName: "Matematika",
            durationSeconds: 5400,
            maxStrikes: 3,
            sebRequired: false,
            questionsJson: [{ slot: 1 }],
            timeOpen: new Date(now.getTime() - 60_000),
            timeClose: new Date(now.getTime() + 3_600_000),
            attempts: [
              {
                id: "att-unbound-1",
                status: "IN_PROGRESS",
                deviceHash: "unbound",
                finalScore: null,
                startedAt: twoDaysAgo,
                finishedAt: null,
              },
            ],
            _count: { attempts: 30 },
          },
          {
            id: "exam-other-class-course",
            moodleCbtId: 11,
            title: "PAS Matematika Kelas 7",
            courseName: "Matematika Kelas 7",
            durationSeconds: 5400,
            maxStrikes: 3,
            sebRequired: false,
            questionsJson: [{ slot: 1 }],
            timeOpen: new Date(now.getTime() - 60_000),
            timeClose: new Date(now.getTime() + 3_600_000),
            attempts: [], // Current student is NOT enrolled in Kelas 7
            _count: { attempts: 32 },
          },
        ]),
      },
      subject: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaClient);

    const lobbyExams = await lobbyRepo.listForStudent("stu-1");
    expect(lobbyExams.map((e) => e.id)).toEqual(["exam-my-course"]);
    expect(lobbyExams[0]?.attempt).toBeNull();

    // 3. StartAttemptUseCase: resets startedAt, binds deviceHash, and populates questionOrder when student starts exam
    const preEnrolledEntity = new AttemptSessionEntity({
      id: "att-unbound-1",
      examId: "exam-my-course",
      userId: "stu-1",
      status: "IN_PROGRESS",
      startedAt: twoDaysAgo,
      extraTimeSeconds: 300,
      strikeCount: 0,
      maxStrikes: 3,
      deviceHash: "unbound",
      ipAddress: "0.0.0.0",
      questionOrder: [],
      answers: new Map(),
      syncVersion: 0,
      syncedToMoodle: false,
      lastHeartbeatAt: twoDaysAgo,
    });

    const saveSpy = vi.fn(async (entity: AttemptSessionEntity) => entity);
    const attemptRepo: AttemptRepositoryInterface = {
      findById: vi.fn(),
      findByExamAndUser: vi.fn().mockResolvedValue(preEnrolledEntity),
      findAll: vi.fn(),
      save: saveSpy,
      syncBatchAnswers: vi.fn(),
      recordViolation: vi.fn(),
      submitAttempt: vi.fn(),
    };
    const examRepo: ExamRepositoryInterface = {
      findById: vi.fn().mockResolvedValue(
        new ExamEntity({
          id: "exam-my-course",
          moodleCbtId: 10,
          title: "PAS Matematika Kelas 9",
          courseName: "Matematika",
          durationSeconds: 5400,
          maxStrikes: 3,
          activeToken: "MTK999",
          tokenExpiresAt: new Date(now.getTime() + 900_000),
          questions: [
            new QuestionItemEntity({
              slot: 1,
              questionId: 701,
              type: "multichoice_single",
              stemHtml: "Berapakah 5 + 5?",
              options: [{ key: "A", html: "10" }],
            }),
          ],
          timeOpen: new Date(now.getTime() - 60_000),
          timeClose: new Date(now.getTime() + 3_600_000),
        }),
      ),
      findByMoodleCbtId: vi.fn(),
      save: vi.fn(),
      getAnswerKeys: vi.fn(),
      updateRoomToken: vi.fn(),
      updateExamMetadata: vi.fn(),
    };

    const startUseCase = new StartAttemptUseCase(attemptRepo, examRepo);
    const startResult = await startUseCase.execute({
      examId: "exam-my-course",
      userId: "stu-1",
      roomToken: "MTK999",
      deviceHash: "real-browser-fp-123",
      ipAddress: "103.10.20.30",
    });

    expect(startResult.isSuccess).toBe(true);
    expect(startResult.value.attemptId).toBe("att-unbound-1");
    expect(startResult.value.questionOrder).toEqual([701]);
    expect(startResult.value.extraTimeSeconds).toBe(300);
    // Timer started fresh now, NOT two days ago
    expect(
      new Date(startResult.value.startedAt).getTime(),
    ).toBeGreaterThanOrEqual(now.getTime() - 1000);
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it("aligns moodleClient URL and token resolvers with production .env format", () => {
    vi.stubEnv("NEXT_PUBLIC_MOODLE_URL", '"https://ujian.smphangtuah2jkt.id/"');
    vi.stubEnv(
      "MOODLE_WS_ENDPOINT",
      '"https://ujian.smphangtuah2jkt.id/webservice/rest/server.php"',
    );
    vi.stubEnv("MOODLE_WS_TOKEN", '"test_token_hangtuah_123"');

    expect(resolveMoodleBaseUrl()).toBe("https://ujian.smphangtuah2jkt.id");
    expect(resolveMoodleWsEndpoint()).toBe(
      "https://ujian.smphangtuah2jkt.id/webservice/rest/server.php",
    );
    expect(resolveMoodleToken()).toBe("test_token_hangtuah_123");
  });
});
