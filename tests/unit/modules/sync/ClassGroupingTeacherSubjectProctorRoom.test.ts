import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { normalizeClassGroupName } from "@/libs/classGroupingUtils";
import { MoodleSyncService } from "@/modules/sync/application/MoodleSyncService";
import {
  bulkUpdateRoleSchema,
  createStaffUserSchema,
} from "@/modules/users/infrastructure/users.validator";

describe("Class Grouping (7A_001 -> 7A), Teacher-Subject Sync, and 1-Proctor-1-Room Validation", () => {
  it("normalizeClassGroupName collapses per-student numbered suffixes into base class names while preserving regular class names", () => {
    const siblings = ["7A_001", "7A_002", "7B_01", "7B_02", "X-RPL-1"];
    expect(normalizeClassGroupName("7A_001", siblings)).toBe("7A");
    expect(normalizeClassGroupName("7A_002", siblings)).toBe("7A");
    expect(normalizeClassGroupName("7B_01", siblings)).toBe("7B");
    expect(normalizeClassGroupName("8C-015", siblings)).toBe("8C");
    expect(normalizeClassGroupName("X-RPL-1", siblings)).toBe("X-RPL-1");
    expect(normalizeClassGroupName("XII IPA 1", siblings)).toBe("XII IPA 1");
  });

  it("SyncRepository consolidates numbered cohorts (7A_001, 7A_002 -> 7A), cleans legacy DB rows, and assigns each student to 1 ClassGroup", async () => {
    const storedGroups: Array<{
      id: string;
      moodleId: number | null;
      name: string;
      code: string | null;
      description: string | null;
    }> = [
      {
        id: "legacy-cg-1",
        moodleId: 57,
        name: "7A_001",
        code: "7A_001",
        description: "Kelas 7A_001",
      },
      {
        id: "legacy-cg-2",
        moodleId: 374,
        name: "7A_002",
        code: "7A_002",
        description: "Kelas 7A_002",
      },
    ];
    const storedUsers: Array<{
      id: string;
      moodleUserId: number | null;
      username: string;
      fullName: string;
      role: "STUDENT" | "TEACHER" | "ADMIN" | "PROCTOR";
      passwordHash: string;
      classGroupId: string | null;
      className: string | null;
      isActive: boolean;
    }> = [];
    const storedSubjectTeachers: Array<{ subjectId: string; userId: string }> =
      [];

    const db = {
      courseCategory: { findMany: vi.fn().mockResolvedValue([]) },
      subject: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "sub-mtk" }),
        update: vi.fn().mockResolvedValue({ id: "sub-mtk" }),
      },
      subjectTeacher: {
        findMany: vi.fn().mockResolvedValue([]),
        createMany: vi.fn(
          async ({
            data,
          }: {
            data: Array<{ subjectId: string; userId: string }>;
          }) => {
            storedSubjectTeachers.push(...data);
            return { count: data.length };
          },
        ),
      },
      classGroup: {
        findMany: vi.fn(async () => [...storedGroups]),
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              OR?: Array<{ name?: string; moodleId?: { in: number[] } }>;
              name?: string;
            };
          }) => {
            if (where.name) {
              return storedGroups.find((g) => g.name === where.name) ?? null;
            }
            for (const cond of where.OR ?? []) {
              if (cond.name) {
                const match = storedGroups.find((g) => g.name === cond.name);
                if (match) return match;
              }
              if (cond.moodleId?.in) {
                const match = storedGroups.find(
                  (g) =>
                    g.moodleId !== null &&
                    cond.moodleId?.in.includes(g.moodleId),
                );
                if (match) return match;
              }
            }
            return null;
          },
        ),
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              moodleId?: number | null;
              name: string;
              code: string | null;
              description: string | null;
            };
          }) => {
            const rec = {
              id: `cg-${storedGroups.length + 1}`,
              moodleId: data.moodleId ?? null,
              name: data.name,
              code: data.code,
              description: data.description,
            };
            storedGroups.push(rec);
            return rec;
          },
        ),
        update: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Partial<{
              moodleId: number | null;
              name: string;
              code: string | null;
              description: string | null;
            }>;
          }) => {
            const target = storedGroups.find((g) => g.id === where.id);
            if (target) Object.assign(target, data);
            return target;
          },
        ),
        deleteMany: vi.fn(
          async ({ where }: { where: { id: { in: string[] } } }) => {
            const removeSet = new Set(where.id.in);
            for (let i = storedGroups.length - 1; i >= 0; i--) {
              if (removeSet.has(storedGroups[i]?.id ?? "")) {
                storedGroups.splice(i, 1);
              }
            }
            return { count: removeSet.size };
          },
        ),
      },
      user: {
        findMany: vi.fn(
          async ({
            where,
          }: {
            where?: { moodleUserId?: { in: number[] }; role?: string };
          } = {}) => {
            return storedUsers.filter((u) => {
              if (where?.role && u.role !== where.role) return false;
              if (
                where?.moodleUserId?.in &&
                (u.moodleUserId === null ||
                  !where.moodleUserId.in.includes(u.moodleUserId))
              ) {
                return false;
              }
              return true;
            });
          },
        ),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              moodleUserId: number;
              username: string;
              fullName: string;
              role: "STUDENT" | "TEACHER";
              passwordHash: string;
              classGroupId: string | null;
              className: string | null;
            };
          }) => {
            const rec = {
              id: `usr-${storedUsers.length + 1}`,
              moodleUserId: data.moodleUserId,
              username: data.username,
              fullName: data.fullName,
              role: data.role,
              passwordHash: data.passwordHash,
              classGroupId: data.classGroupId,
              className: data.className,
              isActive: true,
            };
            storedUsers.push(rec);
            return rec;
          },
        ),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      exam: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "ex-1" }),
      },
      question: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };

    // Pre-populate a teacher user so syncCourseTeachers links teacher_user_ids -> SubjectTeacher
    storedUsers.push({
      id: "teacher-uuid-1",
      moodleUserId: 901,
      username: "guru_mtk",
      fullName: "Bu Sari",
      role: "TEACHER",
      passwordHash: "",
      classGroupId: null,
      className: null,
      isActive: true,
    });

    const callMoodle = vi.fn().mockResolvedValue({
      success: true,
      message: "ok",
      data_json: JSON.stringify({
        courses: [
          {
            id: 101,
            name: "Matematika",
            teacher_user_ids: [901],
          },
        ],
        classes: [
          { id: 57, name: "7A_001", code: "7A_001" },
          { id: 374, name: "7A_002", code: "7A_002" },
        ],
        students: [
          {
            user_id: 501,
            username: "siswa_01",
            full_name: "Ahmad",
            role: "STUDENT",
            class_id: 57,
            class_name: "7A_001",
          },
          {
            user_id: 502,
            username: "siswa_02",
            full_name: "Bela",
            role: "STUDENT",
            class_id: 0, // Even without cohort id, class_name "7A_002" maps to 7A
            class_name: "7A_002",
          },
        ],
        exams: [],
        questions: [],
      }),
    });

    const syncService = new MoodleSyncService(
      db as unknown as PrismaClient,
      callMoodle,
    );
    const res = await syncService.pullAllFromMoodle();

    expect(res.success).toBe(true);
    // Legacy 7A_001 & 7A_002 consolidated into 1 ClassGroup named "7A"
    expect(storedGroups).toHaveLength(1);
    expect(storedGroups[0]?.name).toBe("7A");

    // Both students belong to that single ClassGroup "7A"
    const studentRows = storedUsers.filter((u) => u.role === "STUDENT");
    expect(studentRows).toHaveLength(2);
    expect(studentRows[0]?.classGroupId).toBe(storedGroups[0]?.id);
    expect(studentRows[0]?.className).toBe("7A");
    expect(studentRows[1]?.classGroupId).toBe(storedGroups[0]?.id);
    expect(studentRows[1]?.className).toBe("7A");

    // Teacher 901 linked to Matematika via SubjectTeacher
    expect(storedSubjectTeachers).toEqual([
      { subjectId: "sub-mtk", userId: "teacher-uuid-1" },
    ]);
  });

  it("enforces 1 Proctor = 1 Exam Room in staff user validation schemas", () => {
    const missingRoom = createStaffUserSchema.safeParse({
      username: "proktor1",
      fullName: "Pengawas Ruang 1",
      password: "Password123",
      role: "PROCTOR",
      roomCode: "",
    });
    expect(missingRoom.success).toBe(false);

    const multiRoom = createStaffUserSchema.safeParse({
      username: "proktor1",
      fullName: "Pengawas Ruang 1",
      password: "Password123",
      role: "PROCTOR",
      roomCode: "LAB-01, LAB-02",
    });
    expect(multiRoom.success).toBe(false);

    const validSingleRoom = createStaffUserSchema.safeParse({
      username: "proktor1",
      fullName: "Pengawas Ruang 1",
      password: "Password123",
      role: "PROCTOR",
      roomCode: "LAB-01",
    });
    expect(validSingleRoom.success).toBe(true);

    const bulkMultiRoom = bulkUpdateRoleSchema.safeParse({
      userIds: ["u-1"],
      role: "PROCTOR",
      roomCode: "LAB-01;LAB-02",
    });
    expect(bulkMultiRoom.success).toBe(false);
  });
});
