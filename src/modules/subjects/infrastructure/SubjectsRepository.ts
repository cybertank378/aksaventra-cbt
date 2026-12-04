import { prisma } from "@/libs/prisma";
import { QuestionsRepository } from "@/modules/questions/infrastructure/QuestionsRepository";
import { moodleSyncService } from "@/modules/sync/application/MoodleSyncService";
import type {
  CourseCategoryDTO,
  CreateCourseCategoryInputDTO,
  CreateSubjectInputDTO,
  SubjectDetailDTO,
  SubjectDTO,
  UpdateCourseCategoryInputDTO,
  UpdateSubjectInputDTO,
} from "../domain/dto/SubjectDTO";
import type {
  SubjectQueryOptions,
  SubjectsRepositoryInterface,
} from "../domain/interfaces/SubjectsRepositoryInterface";

type CategoryWithParent = {
  id: string;
  moodleCategoryId: number | null;
  name: string;
  idNumber: string | null;
  parentId: string | null;
  depth: number;
  isVisible: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  parent?: {
    id: string;
    name: string;
    isVisible: boolean;
  } | null;
};

type SubjectWithCategory = {
  id: string;
  moodleCourseId: number | null;
  courseIdNumber?: string | null;
  name: string;
  shortName: string | null;
  description: string | null;
  isVisible: boolean;
  categoryId?: string | null;
  category?: {
    id: string;
    name: string;
    isVisible: boolean;
    parentId: string | null;
    parent?: {
      id: string;
      name: string;
      isVisible: boolean;
    } | null;
  } | null;
  createdAt: Date;
  updatedAt: Date;
};

function computeSubjectHierarchyMeta(s: SubjectWithCategory) {
  const courseVisible = s.isVisible ?? true;
  const cat = s.category ?? null;
  const hasParent = Boolean(cat?.parent);

  // If category has a parent, cat is the Subcategory and cat.parent is Course Category (Induk).
  // If category has no parent, cat is the Course Category (Induk) directly.
  const categoryVisible = cat ? (cat.isVisible ?? true) : true;
  const parentCategoryVisible = cat?.parent
    ? (cat.parent.isVisible ?? true)
    : true;
  const effectiveVisible =
    courseVisible && categoryVisible && parentCategoryVisible;

  return {
    categoryId: s.categoryId ?? cat?.id ?? null,
    categoryName: cat?.name ?? null,
    categoryVisible,
    parentCategoryId: hasParent ? (cat?.parent?.id ?? null) : (cat?.id ?? null),
    parentCategoryName: hasParent
      ? (cat?.parent?.name ?? null)
      : (cat?.name ?? null),
    parentCategoryVisible,
    effectiveVisible,
  };
}

export class SubjectsRepository implements SubjectsRepositoryInterface {
  async getAllNames(options?: SubjectQueryOptions): Promise<string[]> {
    const onlyStudentVisible = Boolean(options?.onlyStudentVisible);
    const subjectSet = new Set<string>();
    const hiddenSubjectNames = new Set<string>();

    try {
      const subjects = await this.fetchSubjectsWithCategory();
      for (const s of subjects) {
        const trimmed = s.name?.trim();
        if (!trimmed) continue;
        const meta = computeSubjectHierarchyMeta(s);
        if (onlyStudentVisible && !meta.effectiveVisible) {
          hiddenSubjectNames.add(trimmed.toLowerCase());
          continue;
        }
        subjectSet.add(trimmed);
      }
    } catch {
      // Fallback gracefully
    }

    try {
      const exams = await prisma.exam.findMany({
        select: { courseName: true },
        distinct: ["courseName"],
      });
      for (const exam of exams) {
        const trimmed = exam.courseName?.trim();
        if (!trimmed) continue;
        if (
          onlyStudentVisible &&
          hiddenSubjectNames.has(trimmed.toLowerCase())
        ) {
          continue;
        }
        subjectSet.add(trimmed);
      }
    } catch {
      // Ignore
    }

    if (!onlyStudentVisible) {
      try {
        const questionsRepo = new QuestionsRepository();
        const questions = await questionsRepo.findMany();
        for (const q of questions) {
          if (q.subject?.trim()) subjectSet.add(q.subject.trim());
        }
      } catch {
        // Ignore
      }
    }

    return Array.from(subjectSet).sort((a, b) => a.localeCompare(b));
  }

  private async fetchSubjectsWithCategory(): Promise<SubjectWithCategory[]> {
    try {
      return (await prisma.subject.findMany({
        orderBy: { name: "asc" },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              isVisible: true,
              parentId: true,
              parent: {
                select: {
                  id: true,
                  name: true,
                  isVisible: true,
                },
              },
            },
          },
        },
      })) as SubjectWithCategory[];
    } catch {
      // Graceful fallback when CourseCategory table/columns are not yet migrated
      return (await prisma.subject
        .findMany({ orderBy: { name: "asc" } })
        .catch(() => [])) as SubjectWithCategory[];
    }
  }

  async getAllDetailed(options?: SubjectQueryOptions): Promise<SubjectDTO[]> {
    const onlyStudentVisible = Boolean(options?.onlyStudentVisible);
    const [subjects, questions, exams] = await Promise.all([
      this.fetchSubjectsWithCategory(),
      prisma.question
        .findMany({
          select: { subject: true, gradeLevel: true },
        })
        .catch(() => []),
      prisma.exam
        .findMany({
          select: { courseName: true },
        })
        .catch(() => []),
    ]);

    const qCountMap = new Map<string, number>();
    const gradeMap = new Map<string, Set<string>>();
    for (const q of questions) {
      const key = (q.subject ?? "").trim().toLowerCase();
      if (!key) continue;
      qCountMap.set(key, (qCountMap.get(key) ?? 0) + 1);
      if (!gradeMap.has(key)) gradeMap.set(key, new Set());
      if (q.gradeLevel?.trim()) gradeMap.get(key)?.add(q.gradeLevel.trim());
    }

    const eCountMap = new Map<string, number>();
    for (const e of exams) {
      const key = (e.courseName ?? "").trim().toLowerCase();
      if (!key) continue;
      eCountMap.set(key, (eCountMap.get(key) ?? 0) + 1);
    }

    const mapped = subjects.map((s) => {
      const key = s.name.trim().toLowerCase();
      const meta = computeSubjectHierarchyMeta(s);
      return {
        id: s.id,
        moodleCourseId: s.moodleCourseId,
        courseIdNumber: s.courseIdNumber ?? null,
        name: s.name,
        shortName: s.shortName,
        description: s.description,
        isVisible: s.isVisible ?? true,
        effectiveVisible: meta.effectiveVisible,
        categoryId: meta.categoryId,
        categoryName: meta.categoryName,
        categoryVisible: meta.categoryVisible,
        parentCategoryId: meta.parentCategoryId,
        parentCategoryName: meta.parentCategoryName,
        parentCategoryVisible: meta.parentCategoryVisible,
        questionCount: qCountMap.get(key) ?? 0,
        examCount: eCountMap.get(key) ?? 0,
        gradeLevels: Array.from(gradeMap.get(key) ?? []).sort(),
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      };
    });

    if (onlyStudentVisible) {
      return mapped.filter((item) => item.effectiveVisible);
    }
    return mapped;
  }

  async getById(id: string): Promise<SubjectDetailDTO | null> {
    let s: SubjectWithCategory | null = null;
    try {
      s = (await prisma.subject.findUnique({
        where: { id },
        include: {
          category: {
            select: {
              id: true,
              name: true,
              isVisible: true,
              parentId: true,
              parent: {
                select: {
                  id: true,
                  name: true,
                  isVisible: true,
                },
              },
            },
          },
        },
      })) as SubjectWithCategory | null;
    } catch {
      s = (await prisma.subject
        .findUnique({ where: { id } })
        .catch(() => null)) as SubjectWithCategory | null;
    }
    if (!s) return null;

    const [questions, exams] = await Promise.all([
      prisma.question
        .findMany({
          where: { subject: s.name },
          select: {
            id: true,
            code: true,
            gradeLevel: true,
            type: true,
            points: true,
          },
          orderBy: { createdAt: "desc" },
        })
        .catch(() => []),
      prisma.exam
        .findMany({
          where: { courseName: s.name },
          select: {
            id: true,
            title: true,
            durationSeconds: true,
            timeOpen: true,
          },
          orderBy: { timeOpen: "desc" },
        })
        .catch(() => []),
    ]);

    const gradeSet = new Set<string>();
    for (const q of questions) {
      if (q.gradeLevel?.trim()) gradeSet.add(q.gradeLevel.trim());
    }

    const meta = computeSubjectHierarchyMeta(s);

    return {
      id: s.id,
      moodleCourseId: s.moodleCourseId,
      courseIdNumber: s.courseIdNumber ?? null,
      name: s.name,
      shortName: s.shortName,
      description: s.description,
      isVisible: s.isVisible ?? true,
      effectiveVisible: meta.effectiveVisible,
      categoryId: meta.categoryId,
      categoryName: meta.categoryName,
      categoryVisible: meta.categoryVisible,
      parentCategoryId: meta.parentCategoryId,
      parentCategoryName: meta.parentCategoryName,
      parentCategoryVisible: meta.parentCategoryVisible,
      questionCount: questions.length,
      examCount: exams.length,
      gradeLevels: Array.from(gradeSet).sort(),
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
      questions,
      exams: exams.map((e) => ({
        id: e.id,
        title: e.title,
        durationSeconds: e.durationSeconds,
        timeOpen: e.timeOpen.toISOString(),
      })),
    };
  }

  private async resolveCategoryIdForCreate(
    data: CreateSubjectInputDTO,
  ): Promise<string | null> {
    if (data.categoryId) {
      return data.categoryId;
    }
    const parentName = data.parentCategoryName?.trim() || "";
    const subName = data.subcategoryName?.trim() || "";
    if (!parentName && !subName) {
      return null;
    }

    let parentCatId: string | null = null;
    if (parentName) {
      const existingParent = await prisma.courseCategory
        .findFirst({ where: { name: parentName, parentId: null } })
        .catch(() => null);
      if (existingParent) {
        parentCatId = existingParent.id;
      } else {
        const createdParent = await this.createCategory({
          name: parentName,
          parentId: null,
          isVisible: true,
        });
        parentCatId = createdParent.id;
      }
    }

    if (subName) {
      const existingSub = await prisma.courseCategory
        .findFirst({ where: { name: subName, parentId: parentCatId } })
        .catch(() => null);
      if (existingSub) {
        return existingSub.id;
      }
      const createdSub = await this.createCategory({
        name: subName,
        parentId: parentCatId,
        isVisible: true,
      });
      return createdSub.id;
    }

    return parentCatId;
  }

  async create(data: CreateSubjectInputDTO): Promise<SubjectDTO> {
    const name = data.name.trim();
    const isVisible = data.isVisible ?? true;
    const courseIdNumber = data.courseIdNumber?.trim() || null;
    const shortName = data.shortName?.trim() || courseIdNumber || null;
    const resolvedCategoryId = await this.resolveCategoryIdForCreate(
      data,
    ).catch(() => null);

    const subject = await prisma.subject.upsert({
      where: { name },
      create: {
        name,
        courseIdNumber,
        shortName,
        description: data.description?.trim() || null,
        isVisible,
        categoryId: resolvedCategoryId,
      },
      update: {
        ...(courseIdNumber ? { courseIdNumber } : {}),
        ...(shortName ? { shortName } : {}),
        ...(data.description ? { description: data.description.trim() } : {}),
        ...(data.isVisible !== undefined ? { isVisible: data.isVisible } : {}),
        ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
      },
    });

    let moodleCourseId = subject.moodleCourseId;
    if (process.env.NODE_ENV !== "test") {
      const syncRes = await moodleSyncService.pushSubjectToMoodle({
        id: subject.id,
        moodleCourseId: subject.moodleCourseId,
        courseIdNumber: subject.courseIdNumber,
        categoryId: subject.categoryId,
        parentCategoryName: data.parentCategoryName,
        subcategoryName: data.subcategoryName,
        name: subject.name,
        shortName: subject.shortName,
        description: subject.description,
        isVisible: subject.isVisible,
      });
      if (syncRes.moodleId && syncRes.moodleId > 0) {
        moodleCourseId = syncRes.moodleId;
      }
    }

    const detail = await this.getById(subject.id);
    if (detail) {
      const { questions: _q, exams: _e, ...dto } = detail;
      return {
        ...dto,
        moodleCourseId: dto.moodleCourseId ?? moodleCourseId,
      };
    }

    return {
      id: subject.id,
      moodleCourseId,
      courseIdNumber: subject.courseIdNumber ?? null,
      name: subject.name,
      shortName: subject.shortName,
      description: subject.description,
      isVisible: subject.isVisible ?? true,
      effectiveVisible: subject.isVisible ?? true,
      categoryId: subject.categoryId ?? null,
      categoryName: null,
      categoryVisible: true,
      parentCategoryId: null,
      parentCategoryName: null,
      parentCategoryVisible: true,
      questionCount: 0,
      examCount: 0,
      gradeLevels: [],
      createdAt: subject.createdAt.toISOString(),
      updatedAt: subject.updatedAt.toISOString(),
    };
  }

  async update(
    id: string,
    data: UpdateSubjectInputDTO,
  ): Promise<SubjectDTO | null> {
    try {
      const existing = await prisma.subject.findUnique({ where: { id } });
      if (!existing) return null;

      const nextName = data.name?.trim();
      const updated = await prisma.subject.update({
        where: { id },
        data: {
          ...(nextName ? { name: nextName } : {}),
          ...(data.courseIdNumber !== undefined
            ? {
                courseIdNumber: data.courseIdNumber
                  ? data.courseIdNumber.trim()
                  : null,
              }
            : {}),
          ...(data.shortName !== undefined
            ? { shortName: data.shortName ? data.shortName.trim() : null }
            : {}),
          ...(data.description !== undefined
            ? { description: data.description ? data.description.trim() : null }
            : {}),
          ...(data.isVisible !== undefined
            ? { isVisible: data.isVisible }
            : {}),
          ...(data.categoryId !== undefined
            ? { categoryId: data.categoryId || null }
            : {}),
        },
      });

      if (nextName && nextName !== existing.name) {
        await Promise.all([
          prisma.question
            .updateMany({
              where: { subject: existing.name },
              data: { subject: nextName },
            })
            .catch(() => undefined),
          prisma.exam
            .updateMany({
              where: { courseName: existing.name },
              data: { courseName: nextName },
            })
            .catch(() => undefined),
        ]);
      }

      let syncedMoodleCourseId = updated.moodleCourseId;
      if (process.env.NODE_ENV !== "test") {
        const syncRes = await moodleSyncService.pushSubjectToMoodle({
          id: updated.id,
          moodleCourseId: updated.moodleCourseId,
          courseIdNumber: updated.courseIdNumber,
          categoryId: updated.categoryId,
          name: updated.name,
          shortName: updated.shortName,
          description: updated.description,
          isVisible: updated.isVisible,
        });
        if (syncRes.moodleId && syncRes.moodleId > 0) {
          syncedMoodleCourseId = syncRes.moodleId;
        }
      }

      const detail = await this.getById(updated.id);
      if (detail) {
        const { questions: _q, exams: _e, ...dto } = detail;
        return {
          ...dto,
          moodleCourseId: dto.moodleCourseId ?? syncedMoodleCourseId,
        };
      }

      return {
        id: updated.id,
        moodleCourseId: syncedMoodleCourseId,
        courseIdNumber: updated.courseIdNumber ?? null,
        name: updated.name,
        shortName: updated.shortName,
        description: updated.description,
        isVisible: updated.isVisible ?? true,
        effectiveVisible: updated.isVisible ?? true,
        categoryId: updated.categoryId ?? null,
        categoryName: null,
        categoryVisible: true,
        parentCategoryId: null,
        parentCategoryName: null,
        parentCategoryVisible: true,
        questionCount: 0,
        examCount: 0,
        gradeLevels: [],
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    } catch {
      return null;
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const existing = await prisma.subject.findUnique({
        where: { id },
        select: { moodleCourseId: true },
      });
      await prisma.subject.delete({ where: { id } });
      if (process.env.NODE_ENV !== "test" && existing?.moodleCourseId) {
        void moodleSyncService.deleteEntityInMoodle(
          "course",
          existing.moodleCourseId,
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  async getAllCategories(
    options?: SubjectQueryOptions,
  ): Promise<CourseCategoryDTO[]> {
    const onlyStudentVisible = Boolean(options?.onlyStudentVisible);
    let categories: CategoryWithParent[] = [];
    let subjects: Array<{ categoryId: string | null }> = [];
    try {
      const [catRows, subRows] = await Promise.all([
        prisma.courseCategory.findMany({
          orderBy: [{ depth: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
          include: {
            parent: {
              select: { id: true, name: true, isVisible: true },
            },
          },
        }),
        prisma.subject
          .findMany({
            select: { categoryId: true },
          })
          .catch(() => []),
      ]);
      categories = catRows as CategoryWithParent[];
      subjects = subRows;
    } catch {
      return [];
    }

    const courseCountByCat = new Map<string, number>();
    for (const s of subjects) {
      if (s.categoryId) {
        courseCountByCat.set(
          s.categoryId,
          (courseCountByCat.get(s.categoryId) ?? 0) + 1,
        );
      }
    }

    const subCountByParent = new Map<string, number>();
    for (const c of categories) {
      if (c.parentId) {
        subCountByParent.set(
          c.parentId,
          (subCountByParent.get(c.parentId) ?? 0) + 1,
        );
      }
    }

    const mapped: CourseCategoryDTO[] = categories.map((c) => {
      const parentVisible = c.parent ? (c.parent.isVisible ?? true) : true;
      const effectiveVisible = (c.isVisible ?? true) && parentVisible;
      return {
        id: c.id,
        moodleCategoryId: c.moodleCategoryId,
        name: c.name,
        idNumber: c.idNumber,
        parentId: c.parentId,
        parentName: c.parent?.name ?? null,
        parentVisible,
        depth: c.depth,
        isVisible: c.isVisible ?? true,
        effectiveVisible,
        sortOrder: c.sortOrder,
        courseCount: courseCountByCat.get(c.id) ?? 0,
        subcategoryCount: subCountByParent.get(c.id) ?? 0,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    });

    if (onlyStudentVisible) {
      return mapped.filter((c) => c.effectiveVisible);
    }
    return mapped;
  }

  async createCategory(
    data: CreateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO> {
    const name = data.name.trim();
    const parentId = data.parentId ? data.parentId.trim() : null;
    const isVisible = data.isVisible ?? true;

    let parentRec: {
      id: string;
      name: string;
      depth: number;
      isVisible: boolean;
      moodleCategoryId: number | null;
    } | null = null;

    if (parentId) {
      parentRec = await prisma.courseCategory.findUnique({
        where: { id: parentId },
        select: {
          id: true,
          name: true,
          depth: true,
          isVisible: true,
          moodleCategoryId: true,
        },
      });
    }

    const depth = parentRec ? parentRec.depth + 1 : 1;
    const existing = await prisma.courseCategory.findFirst({
      where: { name, parentId: parentRec?.id ?? null },
    });

    const saved = existing
      ? await prisma.courseCategory.update({
          where: { id: existing.id },
          data: {
            ...(data.idNumber !== undefined
              ? { idNumber: data.idNumber?.trim() || null }
              : {}),
            isVisible,
          },
        })
      : await prisma.courseCategory.create({
          data: {
            name,
            idNumber: data.idNumber?.trim() || null,
            parentId: parentRec?.id ?? null,
            depth,
            isVisible,
          },
        });

    let moodleCategoryId = saved.moodleCategoryId;
    if (process.env.NODE_ENV !== "test") {
      const pushRes = await moodleSyncService.pushCategoryToMoodle({
        id: saved.id,
        moodleCategoryId: saved.moodleCategoryId,
        name: saved.name,
        idNumber: saved.idNumber,
        parentId: saved.parentId,
        parentMoodleId: parentRec?.moodleCategoryId ?? 0,
        isVisible: saved.isVisible,
      });
      if (pushRes.moodleId && pushRes.moodleId > 0) {
        moodleCategoryId = pushRes.moodleId;
      }
    }

    const parentVisible = parentRec ? parentRec.isVisible : true;
    return {
      id: saved.id,
      moodleCategoryId,
      name: saved.name,
      idNumber: saved.idNumber,
      parentId: saved.parentId,
      parentName: parentRec?.name ?? null,
      parentVisible,
      depth: saved.depth,
      isVisible: saved.isVisible,
      effectiveVisible: saved.isVisible && parentVisible,
      sortOrder: saved.sortOrder,
      courseCount: 0,
      subcategoryCount: 0,
      createdAt: saved.createdAt.toISOString(),
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  async updateCategory(
    id: string,
    data: UpdateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO | null> {
    try {
      const existing = await prisma.courseCategory.findUnique({
        where: { id },
        include: {
          parent: {
            select: {
              id: true,
              name: true,
              isVisible: true,
              moodleCategoryId: true,
            },
          },
        },
      });
      if (!existing) return null;

      let nextParentId = existing.parentId;
      let nextDepth = existing.depth;
      if (data.parentId !== undefined && data.parentId !== id) {
        nextParentId = data.parentId || null;
        if (nextParentId) {
          const nextParent = await prisma.courseCategory.findUnique({
            where: { id: nextParentId },
            select: { depth: true },
          });
          nextDepth = nextParent ? nextParent.depth + 1 : 2;
        } else {
          nextDepth = 1;
        }
      }

      const updated = await prisma.courseCategory.update({
        where: { id },
        data: {
          ...(data.name?.trim() ? { name: data.name.trim() } : {}),
          ...(data.idNumber !== undefined
            ? { idNumber: data.idNumber ? data.idNumber.trim() : null }
            : {}),
          ...(data.parentId !== undefined
            ? { parentId: nextParentId, depth: nextDepth }
            : {}),
          ...(data.isVisible !== undefined
            ? { isVisible: data.isVisible }
            : {}),
        },
        include: {
          parent: {
            select: {
              id: true,
              name: true,
              isVisible: true,
              moodleCategoryId: true,
            },
          },
        },
      });

      let syncedMoodleCatId = updated.moodleCategoryId;
      if (process.env.NODE_ENV !== "test") {
        const pushRes = await moodleSyncService.pushCategoryToMoodle({
          id: updated.id,
          moodleCategoryId: updated.moodleCategoryId,
          name: updated.name,
          idNumber: updated.idNumber,
          parentId: updated.parentId,
          parentMoodleId: updated.parent?.moodleCategoryId ?? 0,
          isVisible: updated.isVisible,
        });
        if (pushRes.moodleId && pushRes.moodleId > 0) {
          syncedMoodleCatId = pushRes.moodleId;
        }
      }

      const [courseCount, subcategoryCount] = await Promise.all([
        prisma.subject
          .count({ where: { categoryId: updated.id } })
          .catch(() => 0),
        prisma.courseCategory
          .count({ where: { parentId: updated.id } })
          .catch(() => 0),
      ]);

      const parentVisible = updated.parent ? updated.parent.isVisible : true;
      return {
        id: updated.id,
        moodleCategoryId: syncedMoodleCatId,
        name: updated.name,
        idNumber: updated.idNumber,
        parentId: updated.parentId,
        parentName: updated.parent?.name ?? null,
        parentVisible,
        depth: updated.depth,
        isVisible: updated.isVisible,
        effectiveVisible: updated.isVisible && parentVisible,
        sortOrder: updated.sortOrder,
        courseCount,
        subcategoryCount,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    } catch {
      return null;
    }
  }

  async deleteCategory(id: string): Promise<boolean> {
    try {
      const existing = await prisma.courseCategory.findUnique({
        where: { id },
        select: { moodleCategoryId: true },
      });
      await prisma.courseCategory.delete({ where: { id } });
      if (process.env.NODE_ENV !== "test" && existing?.moodleCategoryId) {
        void moodleSyncService.deleteEntityInMoodle(
          "category",
          existing.moodleCategoryId,
        );
      }
      return true;
    } catch {
      return false;
    }
  }
}
