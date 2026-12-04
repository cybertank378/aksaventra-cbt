import type { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ExamRepository } from "@/modules/exams/infrastructure/ExamRepository";
import { SubjectsService } from "@/modules/subjects/application/service/SubjectsService";
import type {
  CourseCategoryDTO,
  SubjectDTO,
} from "@/modules/subjects/domain/dto/SubjectDTO";
import type {
  SubjectQueryOptions,
  SubjectsRepositoryInterface,
} from "@/modules/subjects/domain/interfaces/SubjectsRepositoryInterface";
import { SubjectsController } from "@/modules/subjects/infrastructure/SubjectsController";
import { MoodleSyncService } from "@/modules/sync/application/MoodleSyncService";
import { getEncodedJwtSecret } from "@/security/jwtConfig";

async function makeSignedRequest(
  url: string,
  method: string,
  role: "ADMIN" | "TEACHER" | "PROCTOR" | "STUDENT",
  body?: unknown,
): Promise<NextRequest> {
  const token = await new SignJWT({
    userId: `user-${role.toLowerCase()}`,
    username: role.toLowerCase(),
    role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(getEncodedJwtSecret());

  return new NextRequest(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/**
 * In-memory SubjectsRepository double that models the exact Moodle hierarchy:
 * Course Category (Induk) -> Subcategory (Hide/Unhide) -> Course (Course ID)
 */
function createStatefulHierarchyController() {
  const categories = new Map<
    string,
    {
      id: string;
      moodleCategoryId: number | null;
      name: string;
      idNumber: string | null;
      parentId: string | null;
      depth: number;
      isVisible: boolean;
      sortOrder: number;
    }
  >([
    [
      "cat-ta-2026",
      {
        id: "cat-ta-2026",
        moodleCategoryId: 10,
        name: "Tahun Ajaran 2026/2027",
        idNumber: "TA-2026",
        parentId: null,
        depth: 1,
        isVisible: true,
        sortOrder: 1,
      },
    ],
    [
      "cat-kelas-9",
      {
        id: "cat-kelas-9",
        moodleCategoryId: 11,
        name: "Kelas 9",
        idNumber: "KLS-9",
        parentId: "cat-ta-2026",
        depth: 2,
        isVisible: false, // Initially hidden
        sortOrder: 1,
      },
    ],
    [
      "cat-kelas-8",
      {
        id: "cat-kelas-8",
        moodleCategoryId: 12,
        name: "Kelas 8",
        idNumber: "KLS-8",
        parentId: "cat-ta-2026",
        depth: 2,
        isVisible: true, // Visible
        sortOrder: 2,
      },
    ],
  ]);

  const courses = new Map<
    string,
    {
      id: string;
      moodleCourseId: number | null;
      courseIdNumber: string | null;
      name: string;
      shortName: string | null;
      isVisible: boolean;
      categoryId: string | null;
    }
  >([
    [
      "sub-mtk-9",
      {
        id: "sub-mtk-9",
        moodleCourseId: 101,
        courseIdNumber: "MTK-9",
        name: "Matematika",
        shortName: "MTK-9",
        isVisible: true,
        categoryId: "cat-kelas-9",
      },
    ],
    [
      "sub-ipa-8",
      {
        id: "sub-ipa-8",
        moodleCourseId: 102,
        courseIdNumber: "IPA-8",
        name: "IPA Terpadu",
        shortName: "IPA-8",
        isVisible: true,
        categoryId: "cat-kelas-8",
      },
    ],
  ]);

  const buildCategoryDTO = (id: string): CourseCategoryDTO => {
    const c = categories.get(id);
    if (!c) {
      throw new Error(`Category ${id} not found`);
    }
    const parent = c.parentId ? (categories.get(c.parentId) ?? null) : null;
    const parentVisible = parent ? parent.isVisible : true;
    return {
      id: c.id,
      moodleCategoryId: c.moodleCategoryId,
      name: c.name,
      idNumber: c.idNumber,
      parentId: c.parentId,
      parentName: parent?.name ?? null,
      parentVisible,
      depth: c.depth,
      isVisible: c.isVisible,
      effectiveVisible: c.isVisible && parentVisible,
      sortOrder: c.sortOrder,
      courseCount: Array.from(courses.values()).filter(
        (course) => course.categoryId === c.id,
      ).length,
      subcategoryCount: Array.from(categories.values()).filter(
        (sub) => sub.parentId === c.id,
      ).length,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    };
  };

  const buildSubjectDTO = (id: string): SubjectDTO => {
    const s = courses.get(id);
    if (!s) {
      throw new Error(`Course ${id} not found`);
    }
    const cat = s.categoryId ? (categories.get(s.categoryId) ?? null) : null;
    const parent = cat?.parentId
      ? (categories.get(cat.parentId) ?? null)
      : null;
    const categoryVisible = cat ? cat.isVisible : true;
    const parentCategoryVisible = parent ? parent.isVisible : true;
    const effectiveVisible =
      s.isVisible && categoryVisible && parentCategoryVisible;
    return {
      id: s.id,
      moodleCourseId: s.moodleCourseId,
      courseIdNumber: s.courseIdNumber,
      name: s.name,
      shortName: s.shortName,
      isVisible: s.isVisible,
      effectiveVisible,
      categoryId: cat?.id ?? null,
      categoryName: cat?.name ?? null,
      categoryVisible,
      parentCategoryId: parent?.id ?? cat?.id ?? null,
      parentCategoryName: parent?.name ?? cat?.name ?? null,
      parentCategoryVisible,
      questionCount: 0,
      examCount: 1,
      gradeLevels: [],
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    };
  };

  const repo: SubjectsRepositoryInterface = {
    getAllNames: vi.fn(async (options?: SubjectQueryOptions) => {
      const list = Array.from(courses.keys()).map((id) => buildSubjectDTO(id));
      const filtered = options?.onlyStudentVisible
        ? list.filter((s) => s.effectiveVisible)
        : list;
      return filtered.map((s) => s.name);
    }),
    getAllDetailed: vi.fn(async (options?: SubjectQueryOptions) => {
      const list = Array.from(courses.keys()).map((id) => buildSubjectDTO(id));
      return options?.onlyStudentVisible
        ? list.filter((s) => s.effectiveVisible)
        : list;
    }),
    getById: vi.fn(async () => null),
    create: vi.fn(async (data) => {
      const id = `sub-${courses.size + 1}`;
      courses.set(id, {
        id,
        moodleCourseId: null,
        courseIdNumber: data.courseIdNumber ?? null,
        name: data.name,
        shortName: data.shortName ?? null,
        isVisible: data.isVisible ?? true,
        categoryId: data.categoryId ?? null,
      });
      return buildSubjectDTO(id);
    }),
    update: vi.fn(async () => null),
    delete: vi.fn(async () => true),
    getAllCategories: vi.fn(async (options?: SubjectQueryOptions) => {
      const list = Array.from(categories.keys()).map((id) =>
        buildCategoryDTO(id),
      );
      return options?.onlyStudentVisible
        ? list.filter((c) => c.effectiveVisible)
        : list;
    }),
    createCategory: vi.fn(async (data) => {
      const id = `cat-${categories.size + 1}`;
      const parent = data.parentId ? categories.get(data.parentId) : null;
      categories.set(id, {
        id,
        moodleCategoryId: null,
        name: data.name,
        idNumber: data.idNumber ?? null,
        parentId: data.parentId ?? null,
        depth: parent ? parent.depth + 1 : 1,
        isVisible: data.isVisible ?? true,
        sortOrder: categories.size + 1,
      });
      return buildCategoryDTO(id);
    }),
    updateCategory: vi.fn(async (id, data) => {
      const existing = categories.get(id);
      if (!existing) return null;
      if (data.name !== undefined) existing.name = data.name;
      if (data.idNumber !== undefined) existing.idNumber = data.idNumber;
      if (data.parentId !== undefined) existing.parentId = data.parentId;
      if (data.isVisible !== undefined) existing.isVisible = data.isVisible;
      return buildCategoryDTO(id);
    }),
    deleteCategory: vi.fn(async (id) => categories.delete(id)),
  };

  return {
    repo,
    controller: new SubjectsController(new SubjectsService(repo)),
  };
}

describe("Moodle Course Category -> Subcategory (Hide/Unhide) -> Course ID -> Quiz Flow", () => {
  it("hides Course ID under a hidden Subcategory for STUDENT, while ADMIN and TEACHER always see both hidden and visible items", async () => {
    const { controller } = createStatefulHierarchyController();

    // 1. Subcategory "Kelas 9" is initially hidden -> STUDENT does NOT see Matematika (ID: MTK-9)
    const studentCoursesHiddenRes = await controller.getSubjects(
      await makeSignedRequest(
        "http://localhost/api/subjects?detailed=true",
        "GET",
        "STUDENT",
      ),
    );
    const studentCoursesHiddenJson = await studentCoursesHiddenRes.json();
    expect(studentCoursesHiddenRes.status).toBe(200);
    expect(
      studentCoursesHiddenJson.data.map((s: SubjectDTO) => s.courseIdNumber),
    ).toEqual(["IPA-8"]);

    const studentCatsHiddenRes = await controller.getCategories(
      await makeSignedRequest(
        "http://localhost/api/subjects/categories",
        "GET",
        "STUDENT",
      ),
    );
    const studentCatsHiddenJson = await studentCatsHiddenRes.json();
    expect(
      studentCatsHiddenJson.data.map((c: CourseCategoryDTO) => c.name),
    ).toEqual(["Tahun Ajaran 2026/2027", "Kelas 8"]);

    // 2. ADMIN and TEACHER see BOTH hidden (Kelas 9 -> MTK-9) and visible (Kelas 8 -> IPA-8)
    for (const role of ["ADMIN", "TEACHER"] as const) {
      const coursesRes = await controller.getSubjects(
        await makeSignedRequest(
          "http://localhost/api/subjects?detailed=true",
          "GET",
          role,
        ),
      );
      const coursesJson = await coursesRes.json();
      expect(coursesRes.status).toBe(200);
      expect(coursesJson.data.map((s: SubjectDTO) => s.courseIdNumber)).toEqual(
        ["MTK-9", "IPA-8"],
      );
      const mtk = coursesJson.data.find(
        (s: SubjectDTO) => s.courseIdNumber === "MTK-9",
      );
      expect(mtk.categoryVisible).toBe(false);
      expect(mtk.effectiveVisible).toBe(false);

      const catsRes = await controller.getCategories(
        await makeSignedRequest(
          "http://localhost/api/subjects/categories",
          "GET",
          role,
        ),
      );
      const catsJson = await catsRes.json();
      expect(catsJson.data.map((c: CourseCategoryDTO) => c.name)).toEqual([
        "Tahun Ajaran 2026/2027",
        "Kelas 9",
        "Kelas 8",
      ]);
    }

    // 3. STUDENT & PROCTOR cannot toggle Subcategory Hide/Unhide (403 Forbidden)
    for (const forbiddenRole of ["STUDENT", "PROCTOR"] as const) {
      const forbiddenRes = await controller.updateCategory(
        "cat-kelas-9",
        await makeSignedRequest(
          "http://localhost/api/subjects/categories/cat-kelas-9",
          "PATCH",
          forbiddenRole,
          { isVisible: true },
        ),
      );
      expect(forbiddenRes.status).toBe(403);
    }

    // 4. TEACHER unhides Subcategory "Kelas 9" -> Matematika (ID: MTK-9) immediately appears for STUDENT
    const unhideRes = await controller.updateCategory(
      "cat-kelas-9",
      await makeSignedRequest(
        "http://localhost/api/subjects/categories/cat-kelas-9",
        "PATCH",
        "TEACHER",
        { isVisible: true },
      ),
    );
    expect(unhideRes.status).toBe(200);
    const unhideJson = await unhideRes.json();
    expect(unhideJson.data.isVisible).toBe(true);
    expect(unhideJson.data.effectiveVisible).toBe(true);

    const studentCoursesUnhiddenRes = await controller.getSubjects(
      await makeSignedRequest(
        "http://localhost/api/subjects?detailed=true",
        "GET",
        "STUDENT",
      ),
    );
    const studentCoursesUnhiddenJson = await studentCoursesUnhiddenRes.json();
    expect(
      studentCoursesUnhiddenJson.data.map((s: SubjectDTO) => s.courseIdNumber),
    ).toEqual(["MTK-9", "IPA-8"]);
  });

  it("ExamRepository.listForStudent hides Quiz PAS Ganjil when Subcategory Kelas 9 is hidden, and shows full hierarchy metadata when unhidden", async () => {
    const now = new Date();
    const baseExams = [
      {
        id: "exam-pas-mtk-9",
        moodleCbtId: 500010,
        title: "Quiz PAS Ganjil",
        courseName: "Matematika",
        durationSeconds: 5400,
        maxStrikes: 3,
        sebRequired: false,
        questionsJson: [{ slot: 1 }],
        timeOpen: new Date(now.getTime() - 60_000),
        timeClose: new Date(now.getTime() + 3_600_000),
        attempts: [],
      },
      {
        id: "exam-ipa-8",
        moodleCbtId: 500011,
        title: "Quiz UTS IPA",
        courseName: "IPA Terpadu",
        durationSeconds: 3600,
        maxStrikes: 3,
        sebRequired: false,
        questionsJson: [{ slot: 1 }],
        timeOpen: new Date(now.getTime() - 60_000),
        timeClose: new Date(now.getTime() + 3_600_000),
        attempts: [],
      },
    ];

    // Case A: Subcategory "Kelas 9" is hidden (even though Course Matematika isVisible: true)
    const mockDbHiddenSubcategory = {
      exam: {
        findMany: vi.fn().mockResolvedValue(baseExams),
      },
      subject: {
        findMany: vi.fn().mockResolvedValue([
          {
            name: "Matematika",
            courseIdNumber: "MTK-9",
            isVisible: true,
            category: {
              name: "Kelas 9",
              isVisible: false,
              parent: {
                name: "Tahun Ajaran 2026/2027",
                isVisible: true,
              },
            },
          },
          {
            name: "IPA Terpadu",
            courseIdNumber: "IPA-8",
            isVisible: true,
            category: {
              name: "Kelas 8",
              isVisible: true,
              parent: {
                name: "Tahun Ajaran 2026/2027",
                isVisible: true,
              },
            },
          },
        ]),
      },
    };

    const hiddenRepo = new ExamRepository(
      mockDbHiddenSubcategory as unknown as PrismaClient,
    );
    const hiddenList = await hiddenRepo.listForStudent("student-9a");
    expect(hiddenList.map((e) => e.id)).toEqual(["exam-ipa-8"]);

    // Case B: Subcategory "Kelas 9" is unhidden -> Quiz PAS Ganjil appears with hierarchy + Course ID
    const mockDbUnhiddenSubcategory = {
      exam: {
        findMany: vi.fn().mockResolvedValue(baseExams),
      },
      subject: {
        findMany: vi.fn().mockResolvedValue([
          {
            name: "Matematika",
            courseIdNumber: "MTK-9",
            isVisible: true,
            category: {
              name: "Kelas 9",
              isVisible: true,
              parent: {
                name: "Tahun Ajaran 2026/2027",
                isVisible: true,
              },
            },
          },
          {
            name: "IPA Terpadu",
            courseIdNumber: "IPA-8",
            isVisible: true,
            category: {
              name: "Kelas 8",
              isVisible: true,
              parent: {
                name: "Tahun Ajaran 2026/2027",
                isVisible: true,
              },
            },
          },
        ]),
      },
    };

    const unhiddenRepo = new ExamRepository(
      mockDbUnhiddenSubcategory as unknown as PrismaClient,
    );
    const unhiddenList = await unhiddenRepo.listForStudent("student-9a");
    expect(unhiddenList.map((e) => e.id)).toEqual([
      "exam-pas-mtk-9",
      "exam-ipa-8",
    ]);
    expect(unhiddenList[0]).toMatchObject({
      title: "Quiz PAS Ganjil",
      courseName: "Matematika",
      courseIdNumber: "MTK-9",
      subcategoryName: "Kelas 9",
      parentCategoryName: "Tahun Ajaran 2026/2027",
    });

    // Case C: Parent Induk Category "Tahun Ajaran 2026/2027" is hidden -> hides all courses/quizzes under it
    const mockDbHiddenParent = {
      exam: {
        findMany: vi.fn().mockResolvedValue(baseExams),
      },
      subject: {
        findMany: vi.fn().mockResolvedValue([
          {
            name: "Matematika",
            courseIdNumber: "MTK-9",
            isVisible: true,
            category: {
              name: "Kelas 9",
              isVisible: true,
              parent: {
                name: "Tahun Ajaran 2026/2027",
                isVisible: false,
              },
            },
          },
          {
            name: "IPA Terpadu",
            courseIdNumber: "IPA-8",
            isVisible: true,
            category: {
              name: "Kelas 8",
              isVisible: true,
              parent: {
                name: "Tahun Ajaran 2026/2027",
                isVisible: false,
              },
            },
          },
        ]),
      },
    };

    const parentHiddenRepo = new ExamRepository(
      mockDbHiddenParent as unknown as PrismaClient,
    );
    const parentHiddenList =
      await parentHiddenRepo.listForStudent("student-9a");
    expect(parentHiddenList).toEqual([]);
  });

  it("MoodleSyncService pulls Category Induk -> Subcategory (Hide/Unhide) -> Course (Course ID) -> Quiz and pushes subcategory hide/unhide back to Moodle", async () => {
    const storedCategories: Array<{
      id: string;
      moodleCategoryId: number;
      name: string;
      parentId: string | null;
      isVisible: boolean;
    }> = [];

    const db = {
      courseCategory: {
        findMany: vi.fn(async () =>
          storedCategories.map((c) => ({
            id: c.id,
            moodleCategoryId: c.moodleCategoryId,
          })),
        ),
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              moodleCategoryId?: number;
              name?: string;
              parentId?: string | null;
            };
          }) => {
            if (where.moodleCategoryId !== undefined) {
              return (
                storedCategories.find(
                  (c) => c.moodleCategoryId === where.moodleCategoryId,
                ) ?? null
              );
            }
            return (
              storedCategories.find(
                (c) => c.name === where.name && c.parentId === where.parentId,
              ) ?? null
            );
          },
        ),
        findUnique: vi.fn(async () => null),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              moodleCategoryId: number;
              name: string;
              parentId: string | null;
              isVisible: boolean;
            };
          }) => {
            const rec = {
              id: `cat-uuid-${storedCategories.length + 1}`,
              moodleCategoryId: data.moodleCategoryId,
              name: data.name,
              parentId: data.parentId,
              isVisible: data.isVisible,
            };
            storedCategories.push(rec);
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
              moodleCategoryId: number;
              name: string;
              parentId: string | null;
              isVisible: boolean;
            }>;
          }) => {
            const rec = storedCategories.find((c) => c.id === where.id);
            if (rec) {
              Object.assign(rec, data);
              return rec;
            }
            return { id: where.id, ...data };
          },
        ),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      subject: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "sub-mtk-9" }),
        update: vi.fn().mockResolvedValue({ id: "sub-mtk-9" }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      classGroup: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: "cls-1" }),
        update: vi.fn().mockResolvedValue({ id: "cls-1" }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "usr-1" }),
        update: vi.fn().mockResolvedValue({ id: "usr-1" }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      exam: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "ex-pas" }),
        update: vi.fn().mockResolvedValue({ id: "ex-pas" }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      question: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "q-1" }),
        update: vi.fn().mockResolvedValue({ id: "q-1" }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };

    const callMoodle = vi.fn().mockImplementation(async (fn, params) => {
      if (fn === "mod_cbt_sync_master" && params.action === "pull_all") {
        return {
          success: true,
          message: "ok",
          data_json: JSON.stringify({
            // Intentionally send subcategory BEFORE parent to prove depth-ASC sorting
            categories: [
              {
                id: 11,
                name: "Kelas 9",
                id_number: "KLS-9",
                parent_id: 10,
                depth: 2,
                is_visible: false,
                sort_order: 2,
              },
              {
                id: 10,
                name: "Tahun Ajaran 2026/2027",
                id_number: "TA-2026",
                parent_id: 0,
                depth: 1,
                is_visible: true,
                sort_order: 1,
              },
            ],
            courses: [
              {
                id: 101,
                name: "Matematika",
                short_name: "MTK9",
                course_id_number: "MTK-9",
                category_id: 11,
                is_visible: true,
              },
            ],
            classes: [],
            students: [],
            exams: [
              {
                id: 500010,
                course_id: 101,
                course_name: "Matematika",
                title: "Quiz PAS Ganjil",
                source_type: "quiz",
                moodle_quiz_id: 10,
                time_open: 1794700000,
                time_close: 1794786400,
                duration_seconds: 5400,
                max_strikes: 3,
                active_token: "PAS999",
              },
            ],
            questions: [],
          }),
        };
      }
      if (fn === "mod_cbt_sync_master" && params.action === "push_category") {
        return {
          success: true,
          record_id: 11,
          message: "Category visibility updated in Moodle",
        };
      }
      if (fn === "mod_cbt_sync_master" && params.action === "pull_categories") {
        return {
          success: true,
          message: "ok",
          data_json: JSON.stringify({
            categories: [
              {
                id: 11,
                name: "Kelas 9",
                id_number: "KLS-9",
                parent_id: 10,
                depth: 2,
                is_visible: true,
                sort_order: 2,
              },
            ],
          }),
        };
      }
      return { success: true, data_json: "{}" };
    });

    const syncService = new MoodleSyncService(
      db as unknown as PrismaClient,
      callMoodle,
    );

    const pullResult = await syncService.pullAllFromMoodle();
    expect(pullResult.success).toBe(true);
    expect(pullResult.counts.courses).toBe(1);
    expect(pullResult.counts.exams).toBe(1);

    // Parent category created first (depth 1), then subcategory linked to parent UUID with isVisible: false
    expect(storedCategories).toEqual([
      {
        id: "cat-uuid-1",
        moodleCategoryId: 10,
        name: "Tahun Ajaran 2026/2027",
        parentId: null,
        isVisible: true,
      },
      {
        id: "cat-uuid-2",
        moodleCategoryId: 11,
        name: "Kelas 9",
        parentId: "cat-uuid-1",
        isVisible: false,
      },
    ]);

    // Course Matematika linked to Subcategory UUID + Course ID "MTK-9"
    expect(db.subject.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          moodleCourseId: 101,
          name: "Matematika",
          courseIdNumber: "MTK-9",
          categoryId: "cat-uuid-2",
          isVisible: true,
        }),
      }),
    );

    // Pushing Subcategory Unhide back to Moodle calls push_category with is_visible: true
    const pushRes = await syncService.pushCategoryToMoodle({
      id: "cat-uuid-2",
      moodleCategoryId: 11,
      name: "Kelas 9",
      idNumber: "KLS-9",
      parentId: "cat-uuid-1",
      parentMoodleId: 10,
      isVisible: true,
    });
    expect(pushRes.synced).toBe(true);
    expect(pushRes.moodleId).toBe(11);
    expect(callMoodle).toHaveBeenCalledWith(
      "mod_cbt_sync_master",
      expect.objectContaining({
        action: "push_category",
        payload: JSON.stringify({
          moodle_category_id: 11,
          name: "Kelas 9",
          id_number: "KLS-9",
          parent_moodle_id: 10,
          is_visible: true,
        }),
      }),
    );

    // Inbound webhook for category update pulls updated visibility from Moodle
    const webhookRes = await syncService.handleWebhookEvent({
      entity: "category",
      action: "updated",
      objectId: 11,
    });
    expect(webhookRes.success).toBe(true);
    expect(storedCategories[1]?.isVisible).toBe(true);
  });
});
