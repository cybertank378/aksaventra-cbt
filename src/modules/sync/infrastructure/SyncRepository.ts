import type { Prisma, PrismaClient } from "@prisma/client";
import { normalizeClassGroupName } from "@/libs/classGroupingUtils";
import { cleanHtmlForEditor } from "@/libs/htmlEditorUtils";
import { callMoodleApi as defaultCallMoodleApi } from "@/libs/moodleClient";
import { prisma as defaultPrisma } from "@/libs/prisma";
import { formatStoredRoomAndSeat } from "@/libs/roomSeatUtils";
import type {
  AttemptPushSummary,
  MoodlePullPayload,
  OutboundSyncResult,
  PendingOutboundCounts,
  PushableSyncEntity,
  SyncEntityType,
} from "../domain/dto/SyncDTO";
import type { SyncRepositoryInterface } from "../domain/interfaces/SyncRepositoryInterface";

export type MoodleApiCaller = <T = unknown>(
  wsfunction: string,
  params?: Record<string, unknown>,
  customToken?: string,
) => Promise<T>;

interface MoodleSyncMasterResponse {
  success: boolean;
  message: string;
  record_id?: number;
  data_json: string;
}

interface MoodleManageGroupsResponse {
  success: boolean;
  message: string;
  record_id?: number;
}

interface MoodleManageScheduleResponse {
  success: boolean;
  message: string;
  cbt_id?: number;
}

export function isMoodleUnreachableError(
  errorMessage?: string | null,
): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes("fetch failed") ||
    lower.includes("econnrefused") ||
    lower.includes("etimedout") ||
    lower.includes("ehostunreach") ||
    lower.includes("enotfound") ||
    lower.includes("enetunreach") ||
    lower.includes("econnreset") ||
    lower.includes("socket hang up") ||
    lower.includes("aborterror") ||
    lower.includes("timeouterror") ||
    lower.includes("timed out") ||
    lower.includes("http error! status: 502") ||
    lower.includes("http error! status: 503") ||
    lower.includes("http error! status: 504")
  );
}

const VALID_QUESTION_TYPES = new Set([
  "multichoice",
  "mcma",
  "truefalse",
  "shortanswer",
  "numerical",
  "matching",
  "cloze",
  "essay",
]);

export function normalizeQuestionType(
  rawType: string,
  options?: Array<{ isCorrect?: boolean; fraction?: number }>,
): string {
  const lower = rawType.toLowerCase().trim();

  if (lower === "match") {
    return "matching";
  }
  if (lower === "gapselect" || lower === "ddwtos") {
    return "cloze";
  }
  if (lower === "multichoice_multi") {
    return "mcma";
  }
  if (lower === "multichoice_single" || lower === "multichoice") {
    if (Array.isArray(options)) {
      const correctCount = options.filter(
        (opt) =>
          opt.isCorrect === true ||
          (typeof opt.fraction === "number" && opt.fraction > 0),
      ).length;
      if (correctCount > 1) {
        return "mcma";
      }
    }
    return "multichoice";
  }

  if (VALID_QUESTION_TYPES.has(lower)) {
    return lower;
  }
  return "multichoice";
}

function truncateVarchar(value: string, maxLength = 190): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

function stripPlainHtml(value?: string | null): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export class SyncRepository implements SyncRepositoryInterface {
  private lastExamSyncErrors: string[] = [];
  private moodleCohortIdToClassGroup = new Map<
    number,
    { id: string; name: string }
  >();

  constructor(
    private readonly db: PrismaClient = defaultPrisma,
    private readonly callMoodle: MoodleApiCaller = defaultCallMoodleApi,
  ) {}

  public getLastExamSyncErrors(): string[] {
    return [...this.lastExamSyncErrors];
  }

  /**
   * Fallback reader using Moodle's built-in mod_quiz_get_quizzes_by_courses Web Service
   * in case the remote Moodle server runs an older mod_cbt version before quiz mirroring.
   */
  public async pullMoodleQuizzesFallback(
    courseIds: number[] = [],
  ): Promise<NonNullable<MoodlePullPayload["exams"]>> {
    try {
      const params: Record<string, unknown> = {};
      const validIds = courseIds.filter((id) => Number.isInteger(id) && id > 0);
      validIds.forEach((cid, idx) => {
        params[`courseids[${idx}]`] = cid;
      });

      const res = await this.callMoodle<{
        quizzes?: Array<{
          id?: number;
          course?: number;
          name?: string;
          intro?: string;
          timeopen?: number;
          timeclose?: number;
          timelimit?: number;
        }>;
      }>("mod_quiz_get_quizzes_by_courses", params);

      if (!Array.isArray(res?.quizzes) || res.quizzes.length === 0) {
        return [];
      }

      return res.quizzes
        .filter((q) => Number(q.id) > 0 && Boolean(q.name?.trim()))
        .map((q) => {
          const quizId = Math.trunc(Number(q.id));
          const duration = Math.trunc(Number(q.timelimit ?? 0));
          return {
            id: 500_000 + quizId,
            course_id: Math.trunc(Number(q.course ?? 0)),
            course_name: "",
            title: String(q.name ?? "").trim(),
            intro: typeof q.intro === "string" ? q.intro : "",
            time_open: Math.trunc(Number(q.timeopen ?? 0)),
            time_close: Math.trunc(Number(q.timeclose ?? 0)),
            duration_seconds: duration > 0 ? duration : 5400,
            max_strikes: 3,
            moodle_quiz_id: quizId,
            source_type: "quiz" as const,
          };
        });
    } catch {
      // Built-in mod_quiz_get_quizzes_by_courses may not be attached to mod_cbt_service
      return [];
    }
  }

  /**
   * Fallback reader using Moodle's built-in core_enrol_get_enrolled_users Web Service
   * when a remote Moodle server runs an older mod_cbt build without native enrolled_user_ids.
   * Also ensures discovered student accounts exist locally before exam roster linking.
   */
  public async pullCourseEnrollmentsFallback(
    courseIds: number[],
  ): Promise<Record<number, number[]>> {
    const validCourseIds = Array.from(
      new Set(courseIds.filter((id) => Number.isInteger(id) && id > 1)),
    );
    if (validCourseIds.length === 0) {
      return {};
    }

    const result: Record<number, number[]> = {};
    const discoveredStudents = new Map<
      number,
      NonNullable<MoodlePullPayload["students"]>[number]
    >();

    for (const cid of validCourseIds) {
      try {
        const users = await this.callMoodle<
          Array<{
            id?: number;
            username?: string;
            fullname?: string;
            firstname?: string;
            lastname?: string;
            email?: string;
            roles?: Array<{ shortname?: string }>;
            groups?: Array<{ id?: number; name?: string }>;
          }>
        >("core_enrol_get_enrolled_users", { courseid: cid });

        if (!Array.isArray(users)) {
          continue;
        }

        const studentIds: number[] = [];
        for (const u of users) {
          const uid = Math.trunc(Number(u.id ?? 0));
          const uname = String(u.username ?? "")
            .trim()
            .toLowerCase();
          if (uid <= 0 || !uname || uname === "guest" || uname === "admin") {
            continue;
          }

          const isStaff =
            Array.isArray(u.roles) &&
            u.roles.some((r) => {
              const short = String(r.shortname ?? "")
                .trim()
                .toLowerCase();
              return (
                short === "manager" ||
                short === "coursecreator" ||
                short === "editingteacher" ||
                short === "teacher"
              );
            });
          if (isStaff) {
            continue;
          }

          studentIds.push(uid);

          if (!discoveredStudents.has(uid)) {
            const first = String(u.firstname ?? "").trim();
            const last = String(u.lastname ?? "").trim();
            const full =
              String(u.fullname ?? "").trim() ||
              `${first} ${last !== "-" ? last : ""}`.trim() ||
              uname;
            const groupName =
              Array.isArray(u.groups) && u.groups[0]?.name
                ? String(u.groups[0].name).trim()
                : "";
            discoveredStudents.set(uid, {
              user_id: uid,
              username: uname,
              full_name: full,
              email: u.email ? String(u.email).trim() : "",
              role: "STUDENT",
              class_name: groupName,
            });
          }
        }

        result[cid] = studentIds;
      } catch {
        // core_enrol_get_enrolled_users may not be attached to mod_cbt_service; skip silently
        break;
      }
    }

    if (discoveredStudents.size > 0) {
      try {
        await this.upsertStudents(Array.from(discoveredStudents.values()));
      } catch {
        // Non-fatal if student upsert fails
      }
    }

    return result;
  }

  public async pullFromMoodle(action: string): Promise<MoodlePullPayload> {
    const res = await this.callMoodle<MoodleSyncMasterResponse>(
      "mod_cbt_sync_master",
      {
        action,
        payload: "{}",
      },
    );

    if (!res?.data_json) {
      return {};
    }

    return JSON.parse(res.data_json) as MoodlePullPayload;
  }

  public async deleteEntity(
    entity: SyncEntityType,
    objectId: number,
  ): Promise<void> {
    switch (entity) {
      case "category":
        if (typeof this.db.courseCategory?.deleteMany === "function") {
          await this.db.courseCategory.deleteMany({
            where: { moodleCategoryId: objectId },
          });
        }
        break;
      case "course":
        await this.db.subject.deleteMany({
          where: { moodleCourseId: objectId },
        });
        break;
      case "cohort": {
        const targets = await this.db.classGroup.findMany({
          where: { moodleId: objectId },
          select: { id: true },
        });
        if (targets.length > 0) {
          await this.db.user.updateMany({
            where: { classGroupId: { in: targets.map((t) => t.id) } },
            data: { classGroupId: null, className: null },
          });
        }
        await this.db.classGroup.deleteMany({
          where: { moodleId: objectId },
        });
        break;
      }
      case "user":
        await this.db.user.updateMany({
          where: { moodleUserId: objectId },
          data: { isActive: false },
        });
        break;
      case "cbt":
        await this.db.exam.deleteMany({
          where: { moodleCbtId: objectId },
        });
        break;
      case "question":
        await this.db.question.deleteMany({
          where: { moodleQuestionId: objectId },
        });
        break;
      default:
        break;
    }
  }

  public async upsertCategories(
    categories: NonNullable<MoodlePullPayload["categories"]>,
  ): Promise<number> {
    if (
      categories.length === 0 ||
      typeof this.db.courseCategory?.findFirst !== "function"
    ) {
      return 0;
    }

    // Sort by depth ASC so parent categories are always created before subcategories
    const sorted = [...categories].sort(
      (a, b) =>
        (a.depth ?? 1) - (b.depth ?? 1) ||
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        a.id - b.id,
    );

    const uuidByMoodleId = new Map<number, string>();
    if (typeof this.db.courseCategory.findMany === "function") {
      try {
        const existingAll = await this.db.courseCategory.findMany({
          select: { id: true, moodleCategoryId: true },
        });
        for (const row of existingAll) {
          if (row.moodleCategoryId !== null) {
            uuidByMoodleId.set(row.moodleCategoryId, row.id);
          }
        }
      } catch {
        // Fallback to per-row lookup
      }
    }

    let count = 0;
    for (const cat of sorted) {
      const moodleCatId = Math.trunc(Number(cat.id));
      const name = truncateVarchar(String(cat.name ?? "").trim(), 190);
      if (moodleCatId <= 0 || !name) continue;

      const idNumber = cat.id_number?.trim()
        ? truncateVarchar(cat.id_number.trim(), 190)
        : null;
      const parentMoodleId = Math.trunc(Number(cat.parent_id ?? 0));
      const parentId =
        parentMoodleId > 0
          ? (uuidByMoodleId.get(parentMoodleId) ?? null)
          : null;
      const depth = Math.max(
        1,
        Math.trunc(Number(cat.depth ?? (parentId ? 2 : 1))),
      );
      const isVisible =
        cat.is_visible === undefined
          ? true
          : cat.is_visible !== false &&
            cat.is_visible !== 0 &&
            String(cat.is_visible) !== "0";
      const sortOrder = Math.trunc(Number(cat.sort_order ?? 0));

      try {
        let existing = await this.db.courseCategory.findFirst({
          where: { moodleCategoryId: moodleCatId },
        });
        if (!existing) {
          existing = await this.db.courseCategory.findFirst({
            where: { name, parentId },
          });
        }

        if (existing) {
          const updated = await this.db.courseCategory.update({
            where: { id: existing.id },
            data: {
              moodleCategoryId: moodleCatId,
              name,
              idNumber,
              parentId,
              depth,
              isVisible,
              sortOrder,
            },
          });
          uuidByMoodleId.set(moodleCatId, updated.id);
        } else {
          const created = await this.db.courseCategory.create({
            data: {
              moodleCategoryId: moodleCatId,
              name,
              idNumber,
              parentId,
              depth,
              isVisible,
              sortOrder,
            },
          });
          uuidByMoodleId.set(moodleCatId, created.id);
        }
        count++;
      } catch {
        // Ignore single failing category row so remaining hierarchy continues syncing
      }
    }

    return count;
  }

  public async upsertCourses(
    courses: NonNullable<MoodlePullPayload["courses"]>,
  ): Promise<number> {
    let count = 0;

    type CachedSubject = {
      id: string;
      moodleCourseId: number | null;
      courseIdNumber?: string | null;
      name: string;
      shortName: string | null;
      description: string | null;
      isVisible?: boolean;
      categoryId?: string | null;
    };

    const categoryUuidByMoodleId = new Map<number, string>();
    if (
      courses.length > 0 &&
      typeof this.db.courseCategory?.findMany === "function"
    ) {
      try {
        const catRows = await this.db.courseCategory.findMany({
          where: { moodleCategoryId: { not: null } },
          select: { id: true, moodleCategoryId: true },
        });
        for (const cr of catRows) {
          if (cr.moodleCategoryId !== null) {
            categoryUuidByMoodleId.set(cr.moodleCategoryId, cr.id);
          }
        }
      } catch {
        // Ignore when CourseCategory table is not yet migrated
      }
    }

    const existingByMoodleId = new Map<number, CachedSubject>();
    const existingByName = new Map<string, CachedSubject>();
    const hasBulkSubjectLookup = typeof this.db.subject.findMany === "function";

    if (hasBulkSubjectLookup && courses.length > 0) {
      const existingSubjects = await this.db.subject.findMany({
        select: {
          id: true,
          moodleCourseId: true,
          courseIdNumber: true,
          name: true,
          shortName: true,
          description: true,
          isVisible: true,
          categoryId: true,
        },
      });
      for (const s of existingSubjects) {
        if (s.moodleCourseId !== null) {
          existingByMoodleId.set(s.moodleCourseId, s);
        }
        existingByName.set(s.name.toLowerCase(), s);
      }
    }

    const resolveUniqueCourseName = (
      rawName: string,
      courseId: number,
      shortName: string | null,
      currentId?: string,
    ): string => {
      const candidateKey = rawName.toLowerCase();
      const collision = existingByName.get(candidateKey);
      if (!collision || collision.id === currentId) {
        return rawName;
      }

      const primarySuffix = shortName ? ` (${shortName})` : ` (#${courseId})`;
      const withPrimary = `${truncateVarchar(
        rawName,
        Math.max(1, 190 - primarySuffix.length),
      )}${primarySuffix}`;
      const primaryCollision = existingByName.get(withPrimary.toLowerCase());
      if (!primaryCollision || primaryCollision.id === currentId) {
        return withPrimary;
      }

      const idSuffix = ` (#${courseId})`;
      return `${truncateVarchar(
        rawName,
        Math.max(1, 190 - idSuffix.length),
      )}${idSuffix}`;
    };

    for (const c of courses) {
      const rawName = truncateVarchar((c.name ?? "").trim(), 190);
      if (!rawName) continue;

      const shortName = c.short_name?.trim()
        ? truncateVarchar(c.short_name.trim(), 190)
        : null;
      const courseIdNumber = c.course_id_number?.trim()
        ? truncateVarchar(c.course_id_number.trim(), 190)
        : null;
      const resolvedCategoryId =
        c.category_id && c.category_id > 0
          ? (categoryUuidByMoodleId.get(c.category_id) ?? null)
          : null;
      const cleanDescription =
        typeof c.description === "string"
          ? truncateVarchar(stripPlainHtml(c.description), 190) || null
          : null;
      const rawVis = c.is_visible !== undefined ? c.is_visible : c.visible;
      const incomingVisible =
        rawVis === undefined
          ? undefined
          : rawVis !== false && rawVis !== 0 && String(rawVis) !== "0";

      let existing: CachedSubject | null = null;
      let resolvedName = rawName;

      if (hasBulkSubjectLookup) {
        existing = existingByMoodleId.get(c.id) ?? null;
        if (!existing) {
          const byName = existingByName.get(rawName.toLowerCase()) ?? null;
          if (
            byName &&
            (byName.moodleCourseId === null || byName.moodleCourseId === c.id)
          ) {
            existing = byName;
          }
        }
        resolvedName = resolveUniqueCourseName(
          rawName,
          c.id,
          shortName,
          existing?.id,
        );
      } else {
        const found = await this.db.subject.findFirst({
          where: {
            OR: [{ moodleCourseId: c.id }, { name: rawName }],
          },
        });
        if (
          found &&
          found.moodleCourseId !== null &&
          found.moodleCourseId !== c.id
        ) {
          const suffix = shortName ? ` (${shortName})` : ` (#${c.id})`;
          resolvedName = `${truncateVarchar(
            rawName,
            Math.max(1, 190 - suffix.length),
          )}${suffix}`;
          existing = null;
        } else {
          existing = found;
        }
      }

      let savedSubjectId = existing?.id ?? null;
      if (existing) {
        savedSubjectId = existing.id;
        const nextShortName = shortName || existing.shortName;
        const nextCourseIdNumber =
          c.course_id_number !== undefined
            ? courseIdNumber
            : (existing.courseIdNumber ?? null);
        const nextCategoryId =
          resolvedCategoryId !== null
            ? resolvedCategoryId
            : (existing.categoryId ?? null);
        const nextDescription = cleanDescription ?? existing.description;
        const currentVisible = existing.isVisible ?? true;
        const nextVisible =
          incomingVisible !== undefined ? incomingVisible : currentVisible;
        const isUnchanged =
          existing.moodleCourseId === c.id &&
          existing.name === resolvedName &&
          existing.shortName === nextShortName &&
          (existing.courseIdNumber ?? null) === nextCourseIdNumber &&
          (existing.categoryId ?? null) === nextCategoryId &&
          existing.description === nextDescription &&
          currentVisible === nextVisible;

        if (!isUnchanged) {
          await this.db.subject.update({
            where: { id: existing.id },
            data: {
              moodleCourseId: c.id,
              name: resolvedName,
              shortName: nextShortName,
              description: nextDescription,
              isVisible: nextVisible,
              ...(nextCourseIdNumber !== null
                ? { courseIdNumber: nextCourseIdNumber }
                : {}),
              ...(nextCategoryId !== null
                ? { categoryId: nextCategoryId }
                : {}),
            },
          });

          if (existing.name !== resolvedName) {
            if (typeof this.db.question?.updateMany === "function") {
              await this.db.question
                .updateMany({
                  where: { subject: existing.name },
                  data: { subject: resolvedName },
                })
                .catch(() => undefined);
            }
            if (typeof this.db.exam?.updateMany === "function") {
              await this.db.exam
                .updateMany({
                  where: { courseName: existing.name },
                  data: { courseName: resolvedName },
                })
                .catch(() => undefined);
            }
          }

          if (hasBulkSubjectLookup) {
            existingByName.delete(existing.name.toLowerCase());
            const updatedRecord: CachedSubject = {
              id: existing.id,
              moodleCourseId: c.id,
              courseIdNumber: nextCourseIdNumber,
              name: resolvedName,
              shortName: nextShortName,
              description: nextDescription,
              isVisible: nextVisible,
              categoryId: nextCategoryId,
            };
            existingByMoodleId.set(c.id, updatedRecord);
            existingByName.set(resolvedName.toLowerCase(), updatedRecord);
          }
        }
      } else {
        const createdVisible = incomingVisible ?? true;
        const created = await this.db.subject.create({
          data: {
            moodleCourseId: c.id,
            name: resolvedName,
            shortName,
            description: cleanDescription,
            isVisible: createdVisible,
            ...(courseIdNumber !== null ? { courseIdNumber } : {}),
            ...(resolvedCategoryId !== null
              ? { categoryId: resolvedCategoryId }
              : {}),
          },
        });
        savedSubjectId = created?.id ?? null;
        if (hasBulkSubjectLookup && created?.id) {
          const createdRecord: CachedSubject = {
            id: created.id,
            moodleCourseId: c.id,
            name: resolvedName,
            shortName,
            description: cleanDescription,
            isVisible: createdVisible,
          };
          existingByMoodleId.set(c.id, createdRecord);
          existingByName.set(resolvedName.toLowerCase(), createdRecord);
        }
      }
      if (
        savedSubjectId &&
        Array.isArray(c.teacher_user_ids) &&
        typeof this.db.subjectTeacher?.findMany === "function" &&
        typeof this.db.user?.findMany === "function"
      ) {
        await this.syncCourseTeachers(savedSubjectId, c.teacher_user_ids);
      }
      count++;
    }
    return count;
  }

  private async syncCourseTeachers(
    subjectId: string,
    teacherMoodleUserIds: number[],
  ): Promise<void> {
    try {
      const cleanMoodleIds = Array.from(
        new Set(
          teacherMoodleUserIds
            .map((id) => Math.trunc(Number(id)))
            .filter((id) => id > 0),
        ),
      );
      if (cleanMoodleIds.length === 0) {
        return;
      }

      const teachers = await this.db.user.findMany({
        where: {
          moodleUserId: { in: cleanMoodleIds },
          role: "TEACHER",
          isActive: true,
        },
        select: { id: true },
      });
      const targetUserIds = new Set(teachers.map((t) => t.id));
      if (targetUserIds.size === 0) {
        return;
      }

      const existingLinks = await this.db.subjectTeacher.findMany({
        where: { subjectId },
        select: { id: true, userId: true },
      });
      const existingUserIds = new Set(existingLinks.map((l) => l.userId));

      const toAdd = Array.from(targetUserIds).filter(
        (uid) => !existingUserIds.has(uid),
      );
      if (
        toAdd.length > 0 &&
        typeof this.db.subjectTeacher.createMany === "function"
      ) {
        await this.db.subjectTeacher
          .createMany({
            data: toAdd.map((userId) => ({ subjectId, userId })),
            skipDuplicates: true,
          })
          .catch(() => undefined);
      }
    } catch {
      // Ignore if SubjectTeacher table is not yet migrated
    }
  }

  public async upsertClasses(
    classes: NonNullable<MoodlePullPayload["classes"]>,
  ): Promise<number> {
    let count = 0;
    const allNames = classes.map((c) => c.name?.trim() || "").filter(Boolean);

    type GroupedCohort = {
      primaryMoodleId: number;
      mergedMoodleIds: number[];
      name: string;
      code: string | null;
      description: string | null;
    };
    const groupedByKey = new Map<string, GroupedCohort>();

    for (const cls of classes) {
      const rawName = cls.name?.trim();
      if (!rawName) continue;
      const canonicalName = normalizeClassGroupName(rawName, allNames);
      const key = canonicalName.toLowerCase();
      const isExact = rawName.toLowerCase() === key;
      const cleanDescription =
        typeof cls.description === "string"
          ? cls.description.replace(/<[^>]*>/g, "").trim() || null
          : null;

      const constituentIds = Array.from(
        new Set(
          [cls.id, ...(cls.merged_cohort_ids ?? [])].filter(
            (id) => Number.isInteger(id) && id > 0,
          ),
        ),
      );

      const existingGroup = groupedByKey.get(key);
      if (!existingGroup) {
        groupedByKey.set(key, {
          primaryMoodleId: cls.id,
          mergedMoodleIds: constituentIds,
          name: canonicalName,
          code: isExact ? cls.code || canonicalName : canonicalName,
          description: isExact ? cleanDescription : `Kelas ${canonicalName}`,
        });
      } else {
        for (const mid of constituentIds) {
          if (!existingGroup.mergedMoodleIds.includes(mid)) {
            existingGroup.mergedMoodleIds.push(mid);
          }
        }
        if (isExact) {
          existingGroup.primaryMoodleId = cls.id;
          existingGroup.code = cls.code || canonicalName;
          if (cleanDescription) {
            existingGroup.description = cleanDescription;
          }
        }
      }
    }

    for (const group of groupedByKey.values()) {
      const existing = await this.db.classGroup.findFirst({
        where: {
          OR: [
            { name: group.name },
            { moodleId: { in: group.mergedMoodleIds } },
          ],
        },
      });

      let savedId: string;
      if (existing) {
        const updated = await this.db.classGroup.update({
          where: { id: existing.id },
          data: {
            moodleId: group.primaryMoodleId,
            name: group.name,
            code: group.code || existing.code,
            description: group.description ?? existing.description,
          },
        });
        savedId = updated?.id ?? existing.id;
        if (existing.name !== group.name) {
          await this.db.user.updateMany({
            where: { classGroupId: savedId },
            data: { className: group.name },
          });
        }
      } else {
        const created = await this.db.classGroup.create({
          data: {
            moodleId: group.primaryMoodleId,
            name: group.name,
            code: group.code,
            description: group.description,
          },
        });
        savedId = created.id;
      }

      for (const mid of group.mergedMoodleIds) {
        this.moodleCohortIdToClassGroup.set(mid, {
          id: savedId,
          name: group.name,
        });
      }
      count++;
    }

    // Consolidate any legacy per-student ClassGroup rows (e.g. "7A_001", "7A_002" -> "7A")
    await this.consolidateLegacyNumberedClassGroups();

    return count;
  }

  private async consolidateLegacyNumberedClassGroups(): Promise<void> {
    if (
      typeof this.db.classGroup?.findMany !== "function" ||
      typeof this.db.classGroup?.deleteMany !== "function"
    ) {
      return;
    }

    try {
      const allGroups = await this.db.classGroup.findMany({
        select: { id: true, name: true, moodleId: true },
        orderBy: { name: "asc" },
      });
      if (allGroups.length <= 1) return;

      const allNames = allGroups.map((g) => g.name);
      const groupsByCanonical = new Map<
        string,
        Array<{ id: string; name: string; moodleId: number | null }>
      >();

      for (const g of allGroups) {
        const canonical = normalizeClassGroupName(g.name, allNames);
        const key = canonical.toLowerCase();
        const list = groupsByCanonical.get(key) ?? [];
        list.push(g);
        groupsByCanonical.set(key, list);
      }

      for (const [key, list] of groupsByCanonical.entries()) {
        if (list.length <= 1) {
          const single = list[0];
          const canonical = normalizeClassGroupName(single.name, allNames);
          if (single.name !== canonical && canonical) {
            await this.db.classGroup
              .update({
                where: { id: single.id },
                data: { name: canonical, code: canonical },
              })
              .catch(() => undefined);
            await this.db.user
              .updateMany({
                where: { classGroupId: single.id },
                data: { className: canonical },
              })
              .catch(() => undefined);
          }
          continue;
        }

        const canonical = normalizeClassGroupName(list[0].name, allNames);
        const exactRow =
          list.find((g) => g.name.toLowerCase() === key) ?? list[0];
        const redundantIds = list
          .filter((g) => g.id !== exactRow.id)
          .map((g) => g.id);

        if (exactRow.name !== canonical) {
          await this.db.classGroup
            .update({
              where: { id: exactRow.id },
              data: { name: canonical, code: canonical },
            })
            .catch(() => undefined);
        }

        if (redundantIds.length > 0) {
          await this.db.user
            .updateMany({
              where: { classGroupId: { in: redundantIds } },
              data: { classGroupId: exactRow.id, className: canonical },
            })
            .catch(() => undefined);

          await this.db.classGroup
            .deleteMany({
              where: { id: { in: redundantIds } },
            })
            .catch(() => undefined);
        }
      }
    } catch {
      // Non-fatal cleanup
    }
  }

  public async upsertStudents(
    students: NonNullable<MoodlePullPayload["students"]>,
  ): Promise<number> {
    let count = 0;
    const classCache = new Map<number, { id: string; name: string } | null>();
    const classByNameCache = new Map<string, { id: string; name: string }>();
    const allIncomingClassNames = students
      .map((s) => s.class_name?.trim() || "")
      .filter(Boolean);

    // Pre-fetch existing users in 1 query to avoid N+1 round-trips & skip unchanged updates
    type CachedUser = {
      id: string;
      moodleUserId: number | null;
      username: string;
      fullName: string;
      role: "ADMIN" | "TEACHER" | "PROCTOR" | "STUDENT";
      passwordHash: string;
      classGroupId: string | null;
      className: string | null;
      isActive: boolean;
    };
    const existingByMoodleId = new Map<number, CachedUser>();
    const existingByUsername = new Map<string, CachedUser>();
    const hasBulkUserLookup = typeof this.db.user.findMany === "function";
    if (hasBulkUserLookup && students.length > 1) {
      const existingUsers = await this.db.user.findMany({
        select: {
          id: true,
          moodleUserId: true,
          username: true,
          fullName: true,
          role: true,
          passwordHash: true,
          classGroupId: true,
          className: true,
          isActive: true,
        },
      });
      for (const u of existingUsers) {
        if (u.moodleUserId !== null) {
          existingByMoodleId.set(u.moodleUserId, u);
        }
        existingByUsername.set(u.username.toLowerCase(), u);
      }
    }

    for (const s of students) {
      const username = s.username?.trim().toLowerCase();
      if (!username) continue;

      const rawRole = s.role?.trim().toUpperCase();
      const incomingRole: "ADMIN" | "TEACHER" | "PROCTOR" | "STUDENT" =
        rawRole === "ADMIN" || rawRole === "MANAGER"
          ? "ADMIN"
          : rawRole === "TEACHER" ||
              rawRole === "EDITINGTEACHER" ||
              rawRole === "COURSECREATOR"
            ? "TEACHER"
            : rawRole === "PROCTOR" || rawRole === "NON_EDITING_TEACHER"
              ? "PROCTOR"
              : rawRole === "STUDENT"
                ? "STUDENT"
                : username === "admin"
                  ? "ADMIN"
                  : "STUDENT";

      let classGroupId: string | null = null;
      const rawClassName =
        incomingRole === "STUDENT" ? s.class_name?.trim() || null : null;
      let className: string | null = rawClassName
        ? normalizeClassGroupName(rawClassName, allIncomingClassNames)
        : null;

      if (incomingRole === "STUDENT" && s.class_id && s.class_id > 0) {
        let cls =
          this.moodleCohortIdToClassGroup.get(s.class_id) ??
          classCache.get(s.class_id);
        if (cls === undefined) {
          const found = await this.db.classGroup.findUnique({
            where: { moodleId: s.class_id },
          });
          cls = found ? { id: found.id, name: found.name } : null;
          classCache.set(s.class_id, cls);
        }
        if (cls) {
          classGroupId = cls.id;
          className = cls.name;
        }
      }

      // Fallback: if student has a class_name (e.g. "7A_001" -> "7A") without cohort moodleId,
      // link them to the single canonical ClassGroup so 1 ClassGroup holds many students.
      if (incomingRole === "STUDENT" && !classGroupId && className) {
        const key = className.toLowerCase();
        let byName = classByNameCache.get(key);
        if (!byName) {
          let existingCg = await this.db.classGroup
            .findFirst({ where: { name: className } })
            .catch(() => null);
          if (!existingCg && typeof this.db.classGroup.create === "function") {
            existingCg = await this.db.classGroup
              .create({
                data: {
                  name: className,
                  code: className,
                  description: `Kelas ${className}`,
                },
              })
              .catch(() => null);
          }
          if (existingCg) {
            byName = { id: existingCg.id, name: existingCg.name };
            classByNameCache.set(key, byName);
          }
        }
        if (byName) {
          classGroupId = byName.id;
          className = byName.name;
        }
      }

      const existing =
        hasBulkUserLookup && students.length > 1
          ? (existingByMoodleId.get(s.user_id) ??
            existingByUsername.get(username) ??
            null)
          : await this.db.user.findFirst({
              where: {
                OR: [{ moodleUserId: s.user_id }, { username }],
              },
            });

      if (existing) {
        const resolvedRole =
          username === "admin"
            ? "ADMIN"
            : s.role
              ? incomingRole
              : existing.role;

        const nextFullName = s.full_name?.trim() || existing.fullName;
        const nextClassGroupId =
          resolvedRole === "STUDENT" ? classGroupId : null;
        const nextClassName = resolvedRole === "STUDENT" ? className : null;

        const incomingHash = s.password_hash?.trim() || "";
        const existingHash = existing.passwordHash || "";
        const shouldUpdateHash =
          incomingHash !== "" &&
          incomingHash !== existingHash &&
          (!existingHash.startsWith("$argon2") ||
            incomingHash.startsWith("$argon2"));

        const isUnchanged =
          existing.moodleUserId === s.user_id &&
          existing.fullName === nextFullName &&
          existing.role === resolvedRole &&
          existing.classGroupId === nextClassGroupId &&
          existing.className === nextClassName &&
          existing.isActive === true &&
          !shouldUpdateHash;

        if (!isUnchanged) {
          await this.db.user.update({
            where: { id: existing.id },
            data: {
              moodleUserId: s.user_id,
              fullName: nextFullName,
              role: resolvedRole,
              ...(shouldUpdateHash ? { passwordHash: incomingHash } : {}),
              classGroupId: nextClassGroupId,
              className: nextClassName,
              isActive: true,
            },
          });
        }
      } else {
        await this.db.user.create({
          data: {
            moodleUserId: s.user_id,
            username,
            fullName: s.full_name?.trim() || username,
            passwordHash:
              s.password_hash?.trim() ||
              (incomingRole === "ADMIN" ? "Admin123*" : "Siswa123*"),
            role: incomingRole,
            classGroupId,
            className,
            roomCode: incomingRole === "STUDENT" ? "LAB-01" : null,
            isActive: true,
          },
        });
      }
      count++;
    }
    return count;
  }

  public async upsertExams(
    exams: NonNullable<MoodlePullPayload["exams"]>,
  ): Promise<number> {
    let count = 0;
    this.lastExamSyncErrors = [];

    // Resolve course_id -> synced Subject.name (preserves disambiguated names across categories)
    const courseNameByMoodleId = new Map<number, string>();
    if (typeof this.db.subject?.findMany === "function" && exams.length > 0) {
      try {
        const subjectRows = await this.db.subject.findMany({
          where: { moodleCourseId: { not: null } },
          select: { moodleCourseId: true, name: true },
        });
        for (const sub of subjectRows) {
          if (sub.moodleCourseId !== null && sub.name?.trim()) {
            courseNameByMoodleId.set(sub.moodleCourseId, sub.name.trim());
          }
        }
      } catch {
        // Fallback gracefully to incoming course_name
      }
    }

    // Batch-load referenced Moodle questions so synced Moodle Quizzes immediately populate questionsJson
    const allMoodleQuestionIds = new Set<number>();
    for (const e of exams) {
      if (Array.isArray(e.question_ids)) {
        for (const qid of e.question_ids) {
          if (Number.isFinite(qid) && qid > 0) {
            allMoodleQuestionIds.add(qid);
          }
        }
      }
    }

    type SyncedQuestionRow = {
      moodleQuestionId: number | null;
      type: string;
      stem: string;
      points: number;
      optionsJson: unknown;
    };
    const questionByMoodleId = new Map<number, SyncedQuestionRow>();
    if (
      allMoodleQuestionIds.size > 0 &&
      typeof this.db.question?.findMany === "function"
    ) {
      try {
        const qRows = await this.db.question.findMany({
          where: {
            moodleQuestionId: { in: Array.from(allMoodleQuestionIds) },
          },
          select: {
            moodleQuestionId: true,
            type: true,
            stem: true,
            points: true,
            optionsJson: true,
          },
        });
        for (const qr of qRows) {
          if (qr.moodleQuestionId !== null) {
            questionByMoodleId.set(qr.moodleQuestionId, qr);
          }
        }
      } catch {
        // Fallback gracefully if question lookup is unavailable
      }
    }

    const toSnapshotQuestionType = (
      rawType: string,
    ):
      | "multichoice_single"
      | "multichoice_multi"
      | "truefalse"
      | "shortanswer"
      | "numerical"
      | "match"
      | "essay" => {
      switch (rawType.toLowerCase()) {
        case "mcma":
        case "multichoice_multi":
          return "multichoice_multi";
        case "truefalse":
          return "truefalse";
        case "shortanswer":
          return "shortanswer";
        case "numerical":
          return "numerical";
        case "matching":
        case "match":
          return "match";
        case "essay":
          return "essay";
        default:
          return "multichoice_single";
      }
    };

    const buildExamQuestions = (questionIds?: number[]) => {
      if (!Array.isArray(questionIds) || questionIds.length === 0) {
        return null;
      }

      const items: Array<{
        slot: number;
        questionId: number;
        type: string;
        stemHtml: string;
        points: number;
        options: Array<{ key: string; html: string }>;
      }> = [];
      const answerKeys: Record<string, string> = {};
      let slot = 1;

      for (const mqid of questionIds) {
        const q = questionByMoodleId.get(mqid);
        if (!q || q.moodleQuestionId === null) continue;

        const mappedType = toSnapshotQuestionType(q.type);
        const rawOpts = Array.isArray(q.optionsJson)
          ? (q.optionsJson as Array<{
              label?: string;
              text?: string;
              isCorrect?: boolean;
            }>)
          : [];
        const options = rawOpts.map((opt, idx) => ({
          key: opt.label || String.fromCharCode(65 + idx),
          html: opt.text || "",
        }));

        const correctKeys = rawOpts
          .map((opt, idx) =>
            opt.isCorrect ? opt.label || String.fromCharCode(65 + idx) : null,
          )
          .filter((k): k is string => Boolean(k));

        items.push({
          slot: slot++,
          questionId: q.moodleQuestionId,
          type: mappedType,
          stemHtml: q.stem,
          points: q.points || 1,
          options,
        });

        if (mappedType === "multichoice_multi") {
          answerKeys[String(q.moodleQuestionId)] = correctKeys.join(",");
        } else if (correctKeys.length > 0) {
          answerKeys[String(q.moodleQuestionId)] = correctKeys[0];
        }
      }

      if (items.length === 0) {
        return null;
      }

      return { items, answerKeys };
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const toSafeInt = (val: unknown, fallback: number): number => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.trunc(n) : fallback;
    };

    for (const e of exams) {
      const moodleCbtId = toSafeInt(e.id, 0);
      if (moodleCbtId <= 0 || !e.title) continue;

      const safeTitle = truncateVarchar(String(e.title).trim(), 190);
      if (!safeTitle) continue;

      const courseId = toSafeInt(e.course_id, 0);
      const resolvedCourseName = truncateVarchar(
        (courseId > 0 ? courseNameByMoodleId.get(courseId) : undefined) ||
          e.course_name?.trim() ||
          "Mata Pelajaran",
        190,
      );

      const rawOpenSec = toSafeInt(e.time_open, 0);
      const rawCloseSec = toSafeInt(e.time_close, 0);
      const openSec = rawOpenSec > 0 ? rawOpenSec : nowSec;
      const closeSec =
        rawCloseSec > 0 ? rawCloseSec : Math.max(nowSec, openSec) + 86400;
      const timeOpen = new Date(openSec * 1000);
      const timeClose = new Date(closeSec * 1000);
      const rawTokenExp = toSafeInt(e.token_expiry, 0);
      const tokenExpiry = new Date(
        (rawTokenExp > 0 ? rawTokenExp : nowSec + 900) * 1000,
      );
      const durationSec = toSafeInt(e.duration_seconds, 0);
      const maxStrikes = Math.max(1, toSafeInt(e.max_strikes, 3));
      const safeToken = truncateVarchar(
        (e.active_token?.trim() || "CBT001").toUpperCase(),
        10,
      );
      const builtQuestions = buildExamQuestions(e.question_ids);

      const saveExamRecord = async (
        includeQuestions: boolean,
      ): Promise<string> => {
        const existing = await this.db.exam.findUnique({
          where: { moodleCbtId },
        });

        if (existing) {
          await this.db.exam.update({
            where: { id: existing.id },
            data: {
              title: safeTitle,
              courseName: resolvedCourseName || existing.courseName,
              durationSeconds:
                durationSec > 0 ? durationSec : existing.durationSeconds,
              maxStrikes: maxStrikes || existing.maxStrikes,
              activeToken: e.active_token?.trim()
                ? safeToken
                : existing.activeToken,
              tokenExpiresAt: tokenExpiry,
              timeOpen,
              timeClose,
              ...(includeQuestions && builtQuestions
                ? {
                    questionsJson:
                      builtQuestions.items as unknown as Prisma.InputJsonValue,
                    answerKeysJson:
                      builtQuestions.answerKeys as unknown as Prisma.InputJsonValue,
                  }
                : {}),
            },
          });
          return existing.id;
        }

        const created = await this.db.exam.create({
          data: {
            moodleCbtId,
            title: safeTitle,
            courseName: resolvedCourseName,
            durationSeconds: durationSec > 0 ? durationSec : 5400,
            maxStrikes,
            sebRequired: false,
            activeToken: safeToken,
            tokenExpiresAt: tokenExpiry,
            questionsJson: (includeQuestions && builtQuestions
              ? builtQuestions.items
              : []) as unknown as Prisma.InputJsonValue,
            answerKeysJson: (includeQuestions && builtQuestions
              ? builtQuestions.answerKeys
              : {}) as unknown as Prisma.InputJsonValue,
            timeOpen,
            timeClose,
          },
        });
        return created.id;
      };

      let savedExamId: string | null = null;
      try {
        savedExamId = await saveExamRecord(true);
        count++;
      } catch (primaryErr) {
        // Retry without oversized inline questionsJson (e.g. MariaDB max_allowed_packet on base64 images)
        // so one heavy quiz never aborts syncing all remaining exams.
        if (builtQuestions) {
          try {
            savedExamId = await saveExamRecord(false);
            count++;
          } catch (retryErr) {
            this.lastExamSyncErrors.push(
              `Exam #${moodleCbtId} (${safeTitle}): ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`,
            );
            continue;
          }
        } else {
          this.lastExamSyncErrors.push(
            `Exam #${moodleCbtId} (${safeTitle}): ${primaryErr instanceof Error ? primaryErr.message : String(primaryErr)}`,
          );
          continue;
        }
      }

      if (
        savedExamId &&
        (Array.isArray(e.enrolled_user_ids) || Array.isArray(e.roster))
      ) {
        await this.syncExamCourseEnrollments(
          savedExamId,
          e.enrolled_user_ids,
          e.roster,
        );
      }
    }
    return count;
  }

  /**
   * Synchronizes Moodle course-enrolled students and explicit CBT roster entries
   * into the local Attempt table (deviceHash='unbound') so enrolled students
   * immediately appear in Exam Participants, Room/Seat layout, and Proctor Monitor.
   */
  private async syncExamCourseEnrollments(
    examId: string,
    enrolledMoodleUserIds?: number[],
    roster?: Array<{
      user_id: number;
      room_code?: string;
      seat_number?: string;
    }>,
  ): Promise<void> {
    if (
      typeof this.db.attempt?.findMany !== "function" ||
      typeof this.db.user?.findMany !== "function"
    ) {
      return;
    }

    try {
      const rosterSeatByMoodleUser = new Map<
        number,
        { roomCode: string; seatNumber: string }
      >();
      const targetMoodleIds = new Set<number>();

      if (Array.isArray(enrolledMoodleUserIds)) {
        for (const rawId of enrolledMoodleUserIds) {
          const mid = Math.trunc(Number(rawId));
          if (mid > 0) {
            targetMoodleIds.add(mid);
          }
        }
      }

      if (Array.isArray(roster)) {
        for (const r of roster) {
          const mid = Math.trunc(Number(r.user_id));
          if (mid > 0) {
            targetMoodleIds.add(mid);
            if (r.seat_number?.trim()) {
              rosterSeatByMoodleUser.set(mid, {
                roomCode: r.room_code?.trim() || "LAB-01",
                seatNumber: r.seat_number.trim(),
              });
            }
          }
        }
      }

      const moodleStudents = await this.db.user.findMany({
        where: {
          role: "STUDENT",
          isActive: true,
          moodleUserId: { not: null },
        },
        select: {
          id: true,
          moodleUserId: true,
          roomCode: true,
        },
      });

      const allMoodleStudentUuidSet = new Set<string>();
      const targetStudentByUuid = new Map<
        string,
        { id: string; moodleUserId: number; roomCode: string | null }
      >();

      for (const stu of moodleStudents) {
        if (stu.moodleUserId === null) continue;
        allMoodleStudentUuidSet.add(stu.id);
        if (targetMoodleIds.has(stu.moodleUserId)) {
          targetStudentByUuid.set(stu.id, {
            id: stu.id,
            moodleUserId: stu.moodleUserId,
            roomCode: stu.roomCode,
          });
        }
      }

      const existingAttempts = await this.db.attempt.findMany({
        where: { examId },
        select: {
          id: true,
          userId: true,
          deviceHash: true,
          syncVersion: true,
          status: true,
          finishedAt: true,
        },
      });

      const existingUserIds = new Set(existingAttempts.map((a) => a.userId));
      const toCreate = Array.from(targetStudentByUuid.values()).filter(
        (stu) => !existingUserIds.has(stu.id),
      );

      if (toCreate.length > 0) {
        const rows = toCreate.map((stu) => ({
          examId,
          userId: stu.id,
          status: "IN_PROGRESS" as const,
          deviceHash: "unbound",
          ipAddress: "0.0.0.0",
          questionOrder: [] as unknown as Prisma.InputJsonValue,
          answersJson: {} as unknown as Prisma.InputJsonValue,
        }));

        if (typeof this.db.attempt.createMany === "function") {
          try {
            await this.db.attempt.createMany({
              data: rows,
              skipDuplicates: true,
            });
          } catch {
            for (const row of rows) {
              await this.db.attempt
                .create({ data: row })
                .catch(() => undefined);
            }
          }
        } else {
          for (const row of rows) {
            await this.db.attempt.create({ data: row }).catch(() => undefined);
          }
        }
      }

      // Apply explicit Moodle cbt_roster room & seat numbers when provided
      if (
        rosterSeatByMoodleUser.size > 0 &&
        typeof this.db.user.update === "function"
      ) {
        for (const stu of targetStudentByUuid.values()) {
          const explicitSeat = rosterSeatByMoodleUser.get(stu.moodleUserId);
          if (explicitSeat) {
            const formatted = formatStoredRoomAndSeat(
              explicitSeat.roomCode,
              explicitSeat.seatNumber,
            );
            if (stu.roomCode !== formatted) {
              await this.db.user
                .update({
                  where: { id: stu.id },
                  data: { roomCode: formatted },
                })
                .catch(() => undefined);
            }
          }
        }
      }

      // Remove untouched 'unbound' placeholders for Moodle students who were unenrolled from the course
      if (
        Array.isArray(enrolledMoodleUserIds) &&
        typeof this.db.attempt.deleteMany === "function"
      ) {
        const staleAttemptIds = existingAttempts
          .filter(
            (att) =>
              att.deviceHash === "unbound" &&
              att.syncVersion === 0 &&
              att.status === "IN_PROGRESS" &&
              att.finishedAt === null &&
              allMoodleStudentUuidSet.has(att.userId) &&
              !targetStudentByUuid.has(att.userId),
          )
          .map((att) => att.id);

        if (staleAttemptIds.length > 0) {
          await this.db.attempt
            .deleteMany({
              where: { id: { in: staleAttemptIds } },
            })
            .catch(() => undefined);
        }
      }
    } catch {
      // Never block exam sync if roster linking encounters a transient error
    }
  }

  public async upsertQuestions(
    questions: NonNullable<MoodlePullPayload["questions"]>,
  ): Promise<number> {
    let count = 0;

    // Pre-fetch synced courses (moodleCourseId -> Subject.name) so questions with course_id map accurately
    const courseNameByMoodleId = new Map<number, string>();
    if (
      typeof this.db.subject?.findMany === "function" &&
      questions.length > 0
    ) {
      try {
        const subjectRows = await this.db.subject.findMany({
          where: { moodleCourseId: { not: null } },
          select: { moodleCourseId: true, name: true },
        });
        for (const sub of subjectRows) {
          if (sub.moodleCourseId !== null && sub.name?.trim()) {
            courseNameByMoodleId.set(sub.moodleCourseId, sub.name.trim());
          }
        }
      } catch {
        // Fallback gracefully if subject lookup is unavailable
      }
    }

    // Pre-fetch existing questions in 1 query to avoid 1,000+ sequential DB round-trips
    const existingByMoodleId = new Map<
      number,
      {
        id: string;
        moodleQuestionId: number | null;
        code: string;
        subject: string;
        gradeLevel: string;
        type: string;
        stem: string;
        points: number;
        tolerance: number | null;
        optionsJson: unknown;
        explanation: string | null;
      }
    >();
    const existingByCode = new Map<
      string,
      {
        id: string;
        moodleQuestionId: number | null;
        code: string;
        subject: string;
        gradeLevel: string;
        type: string;
        stem: string;
        points: number;
        tolerance: number | null;
        optionsJson: unknown;
        explanation: string | null;
      }
    >();
    const hasBulkQuestionLookup =
      typeof this.db.question.findMany === "function";
    if (hasBulkQuestionLookup && questions.length > 1) {
      const existingQuestions = await this.db.question.findMany({
        select: {
          id: true,
          moodleQuestionId: true,
          code: true,
          subject: true,
          gradeLevel: true,
          type: true,
          stem: true,
          points: true,
          tolerance: true,
          optionsJson: true,
          explanation: true,
        },
      });
      for (const eq of existingQuestions) {
        if (eq.moodleQuestionId !== null) {
          existingByMoodleId.set(eq.moodleQuestionId, eq);
        }
        existingByCode.set(eq.code, eq);
      }
    }

    for (const q of questions) {
      const code = q.code?.trim() || `MDL-Q-${q.id}`;
      const type = normalizeQuestionType(q.type || "multichoice", q.options);
      const cleanedStem = q.stem ? cleanHtmlForEditor(q.stem) : "";
      const cleanedExplanation = q.explanation
        ? cleanHtmlForEditor(q.explanation)
        : null;
      const cleanedOptions = Array.isArray(q.options)
        ? q.options.map((opt) => ({
            ...opt,
            text: opt.text ? cleanHtmlForEditor(opt.text) : "",
          }))
        : [];
      const optionsJson = cleanedOptions as unknown as Prisma.InputJsonValue;

      const rawIncomingSubject = q.subject?.trim() || "";
      const courseFromId =
        q.course_id && q.course_id > 0
          ? (courseNameByMoodleId.get(q.course_id) ?? "")
          : "";
      const resolvedIncomingSubject =
        rawIncomingSubject && rawIncomingSubject.toLowerCase() !== "umum"
          ? rawIncomingSubject
          : courseFromId || rawIncomingSubject;

      const existing =
        hasBulkQuestionLookup && questions.length > 1
          ? (existingByMoodleId.get(q.id) ?? existingByCode.get(code) ?? null)
          : await this.db.question.findFirst({
              where: {
                OR: [{ moodleQuestionId: q.id }, { code }],
              },
            });

      if (existing) {
        const nextSubject =
          resolvedIncomingSubject &&
          resolvedIncomingSubject.toLowerCase() !== "umum"
            ? resolvedIncomingSubject
            : existing.subject || resolvedIncomingSubject || "Umum";
        const nextGradeLevel = q.grade_level || existing.gradeLevel;
        const nextStem = cleanedStem || existing.stem;
        const nextPoints = q.points ?? existing.points;
        const nextTolerance =
          q.tolerance !== undefined
            ? q.tolerance
            : (existing.tolerance ?? null);
        const nextExplanation = cleanedExplanation ?? existing.explanation;

        const isUnchanged =
          existing.moodleQuestionId === q.id &&
          existing.subject === nextSubject &&
          existing.gradeLevel === nextGradeLevel &&
          existing.type === type &&
          existing.stem === nextStem &&
          existing.points === nextPoints &&
          (existing.tolerance ?? null) === nextTolerance &&
          existing.explanation === nextExplanation &&
          JSON.stringify(existing.optionsJson ?? []) ===
            JSON.stringify(cleanedOptions);

        if (!isUnchanged) {
          await this.db.question.update({
            where: { id: existing.id },
            data: {
              moodleQuestionId: q.id,
              subject: nextSubject,
              gradeLevel: nextGradeLevel,
              type,
              stem: nextStem,
              points: nextPoints,
              ...(q.tolerance !== undefined
                ? { tolerance: nextTolerance }
                : {}),
              optionsJson,
              explanation: nextExplanation,
            },
          });
        }
      } else {
        await this.db.question.create({
          data: {
            moodleQuestionId: q.id,
            code,
            subject: resolvedIncomingSubject || "Umum",
            gradeLevel: q.grade_level || "X",
            type,
            stem: cleanedStem,
            points: q.points ?? 1,
            ...(q.tolerance !== undefined ? { tolerance: q.tolerance } : {}),
            optionsJson,
            explanation: cleanedExplanation,
          },
        });
      }
      count++;
    }
    return count;
  }

  public async pushClassToMoodle(input: {
    id: string;
    moodleId?: number | null;
    name: string;
    code?: string | null;
    description?: string | null;
  }): Promise<OutboundSyncResult> {
    try {
      const res = await this.callMoodle<MoodleManageGroupsResponse>(
        "mod_cbt_manage_groups",
        {
          action: "create_class",
          payload: JSON.stringify({
            moodle_id: input.moodleId ?? 0,
            name: input.name,
            code: input.code ?? "",
            description: input.description ?? "",
          }),
        },
      );

      if (res?.record_id && res.record_id > 0) {
        await this.db.classGroup.update({
          where: { id: input.id },
          data: { moodleId: res.record_id },
        });
      }

      return { synced: Boolean(res?.success), moodleId: res?.record_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error ? err.message : "Failed to push class to Moodle",
      };
    }
  }

  public async pushStudentToMoodle(input: {
    id: string;
    moodleUserId?: number | null;
    username: string;
    fullName: string;
    password?: string;
    role?: string;
    classGroupId?: string | null;
    isActive?: boolean;
    replaceCohort?: boolean;
  }): Promise<OutboundSyncResult> {
    try {
      let moodleClassId = 0;
      if (input.classGroupId) {
        const cls = await this.db.classGroup.findUnique({
          where: { id: input.classGroupId },
          select: {
            id: true,
            moodleId: true,
            name: true,
            code: true,
            description: true,
          },
        });
        if (cls) {
          if (cls.moodleId && cls.moodleId > 0) {
            moodleClassId = cls.moodleId;
          } else {
            const pushedClass = await this.pushClassToMoodle({
              id: cls.id,
              name: cls.name,
              code: cls.code,
              description: cls.description,
            });
            moodleClassId = pushedClass.moodleId ?? 0;
          }
        }
      }

      const parts = input.fullName.trim().split(/\s+/);
      const firstname = parts[0] || input.username;
      const lastname = parts.slice(1).join(" ") || "-";

      const moodleRolesForRole: Record<string, string[]> = {
        ADMIN: ["manager"],
        TEACHER: ["editingteacher", "coursecreator"],
        PROCTOR: ["teacher"],
        STUDENT: ["student"],
      };
      const normalizedRole = input.role?.toUpperCase() || "STUDENT";
      const moodleRoles = moodleRolesForRole[normalizedRole] ?? ["student"];

      const res = await this.callMoodle<MoodleManageGroupsResponse>(
        "mod_cbt_manage_groups",
        {
          action: "create_student",
          payload: JSON.stringify({
            moodle_user_id: input.moodleUserId ?? 0,
            username: input.username,
            firstname,
            lastname,
            password: input.password || "",
            ...(input.role
              ? { role: normalizedRole, moodle_roles: moodleRoles }
              : {}),
            class_id: moodleClassId,
            replace_cohort: input.replaceCohort ?? true,
            ...(input.isActive !== undefined
              ? { is_active: input.isActive }
              : {}),
          }),
        },
      );

      if (res?.record_id && res.record_id > 0) {
        await this.db.user.update({
          where: { id: input.id },
          data: { moodleUserId: res.record_id },
        });
      }

      return { synced: Boolean(res?.success), moodleId: res?.record_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to push student to Moodle",
      };
    }
  }

  public async pushCategoryToMoodle(input: {
    id: string;
    moodleCategoryId?: number | null;
    name: string;
    idNumber?: string | null;
    parentId?: string | null;
    parentMoodleId?: number | null;
    isVisible?: boolean;
  }): Promise<OutboundSyncResult> {
    try {
      let parentMoodleId = input.parentMoodleId ?? 0;
      if (
        parentMoodleId <= 0 &&
        input.parentId &&
        typeof this.db.courseCategory?.findUnique === "function"
      ) {
        const parentCat = await this.db.courseCategory.findUnique({
          where: { id: input.parentId },
        });
        if (parentCat) {
          if (parentCat.moodleCategoryId && parentCat.moodleCategoryId > 0) {
            parentMoodleId = parentCat.moodleCategoryId;
          } else {
            const pushedParent = await this.pushCategoryToMoodle({
              id: parentCat.id,
              moodleCategoryId: parentCat.moodleCategoryId,
              name: parentCat.name,
              idNumber: parentCat.idNumber,
              parentId: parentCat.parentId,
              isVisible: parentCat.isVisible,
            });
            parentMoodleId = pushedParent.moodleId ?? 0;
          }
        }
      }

      const res = await this.callMoodle<MoodleSyncMasterResponse>(
        "mod_cbt_sync_master",
        {
          action: "push_category",
          payload: JSON.stringify({
            moodle_category_id: input.moodleCategoryId ?? 0,
            name: input.name,
            id_number: input.idNumber ?? "",
            parent_moodle_id: parentMoodleId,
            ...(input.isVisible !== undefined
              ? { is_visible: input.isVisible }
              : {}),
          }),
        },
      );

      if (
        res?.record_id &&
        res.record_id > 0 &&
        typeof this.db.courseCategory?.update === "function"
      ) {
        await this.db.courseCategory.update({
          where: { id: input.id },
          data: { moodleCategoryId: res.record_id },
        });
      }

      return { synced: Boolean(res?.success), moodleId: res?.record_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to push category to Moodle",
      };
    }
  }

  public async pushSubjectToMoodle(input: {
    id: string;
    moodleCourseId?: number | null;
    courseIdNumber?: string | null;
    categoryId?: string | null;
    moodleCategoryId?: number | null;
    parentCategoryName?: string | null;
    subcategoryName?: string | null;
    name: string;
    shortName?: string | null;
    description?: string | null;
    isVisible?: boolean;
  }): Promise<OutboundSyncResult> {
    try {
      let moodleCategoryId = input.moodleCategoryId ?? 0;
      if (
        moodleCategoryId <= 0 &&
        input.categoryId &&
        typeof this.db.courseCategory?.findUnique === "function"
      ) {
        const cat = await this.db.courseCategory
          .findUnique({ where: { id: input.categoryId } })
          .catch(() => null);
        if (cat) {
          if (cat.moodleCategoryId && cat.moodleCategoryId > 0) {
            moodleCategoryId = cat.moodleCategoryId;
          } else {
            const pushedCat = await this.pushCategoryToMoodle({
              id: cat.id,
              moodleCategoryId: cat.moodleCategoryId,
              name: cat.name,
              idNumber: cat.idNumber,
              parentId: cat.parentId,
              isVisible: cat.isVisible,
            });
            moodleCategoryId = pushedCat.moodleId ?? 0;
          }
        }
      }

      const res = await this.callMoodle<MoodleSyncMasterResponse>(
        "mod_cbt_sync_master",
        {
          action: "push_course",
          payload: JSON.stringify({
            moodle_course_id: input.moodleCourseId ?? 0,
            name: input.name,
            short_name: input.shortName ?? "",
            ...(input.courseIdNumber !== undefined
              ? { course_id_number: input.courseIdNumber ?? "" }
              : {}),
            ...(moodleCategoryId > 0
              ? { moodle_category_id: moodleCategoryId }
              : {}),
            ...(input.parentCategoryName
              ? { parent_category_name: input.parentCategoryName }
              : {}),
            ...(input.subcategoryName
              ? { subcategory_name: input.subcategoryName }
              : {}),
            description: input.description ?? "",
            ...(input.isVisible !== undefined
              ? { is_visible: input.isVisible }
              : {}),
          }),
        },
      );

      if (res?.record_id && res.record_id > 0) {
        await this.db.subject.update({
          where: { id: input.id },
          data: { moodleCourseId: res.record_id },
        });
      }

      return { synced: Boolean(res?.success), moodleId: res?.record_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to push subject to Moodle",
      };
    }
  }

  public async pushExamToMoodle(input: {
    id: string;
    moodleCbtId?: number;
    title: string;
    courseName?: string;
    durationSeconds: number;
    maxStrikes: number;
    activeToken: string;
    timeOpen: Date;
    timeClose: Date;
  }): Promise<OutboundSyncResult> {
    try {
      let courseId = 1;
      if (input.courseName) {
        const subject = await this.db.subject.findFirst({
          where: { name: input.courseName },
          select: {
            id: true,
            moodleCourseId: true,
            name: true,
            shortName: true,
            description: true,
            isVisible: true,
          },
        });
        if (subject?.moodleCourseId && subject.moodleCourseId > 1) {
          courseId = subject.moodleCourseId;
        } else if (subject?.id && subject?.name) {
          const pushedCourse = await this.pushSubjectToMoodle(subject);
          if (pushedCourse.moodleId && pushedCourse.moodleId > 1) {
            courseId = pushedCourse.moodleId;
          }
        }
      }

      const res = await this.callMoodle<MoodleManageScheduleResponse>(
        "mod_cbt_manage_schedule",
        {
          action: "save",
          data: JSON.stringify({
            id:
              input.moodleCbtId && input.moodleCbtId > 0
                ? input.moodleCbtId
                : 0,
            course_id: courseId,
            course_name: input.courseName ?? "",
            title: input.title,
            time_open: Math.floor(input.timeOpen.getTime() / 1000),
            time_close: Math.floor(input.timeClose.getTime() / 1000),
            duration_seconds: input.durationSeconds,
            max_strikes: input.maxStrikes,
            active_token: input.activeToken,
          }),
        },
      );

      if (res?.cbt_id && res.cbt_id > 0 && res.cbt_id !== input.moodleCbtId) {
        await this.db.exam.update({
          where: { id: input.id },
          data: { moodleCbtId: res.cbt_id },
        });
      }

      return { synced: Boolean(res?.success), moodleId: res?.cbt_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error ? err.message : "Failed to push exam to Moodle",
      };
    }
  }

  public async pushQuestionToMoodle(input: {
    id: string;
    moodleQuestionId?: number | null;
    moodleCourseId?: number | null;
    subject?: string | null;
    code: string;
    type: string;
    stem: string;
    points: number;
    tolerance?: number | null;
    explanation?: string | null;
    options: Array<{ text: string; isCorrect?: boolean }>;
  }): Promise<OutboundSyncResult> {
    try {
      let moodleCourseId = input.moodleCourseId ?? 0;
      const subjectName = input.subject?.trim() || "";
      if (
        moodleCourseId <= 1 &&
        subjectName !== "" &&
        typeof this.db.subject?.findFirst === "function"
      ) {
        const sub = await this.db.subject
          .findFirst({
            where: { name: subjectName },
            select: { moodleCourseId: true },
          })
          .catch(() => null);
        if (sub?.moodleCourseId && sub.moodleCourseId > 1) {
          moodleCourseId = sub.moodleCourseId;
        }
      }

      const res = await this.callMoodle<MoodleSyncMasterResponse>(
        "mod_cbt_sync_master",
        {
          action: "push_question",
          payload: JSON.stringify({
            moodle_question_id: input.moodleQuestionId ?? 0,
            ...(moodleCourseId > 1 ? { moodle_course_id: moodleCourseId } : {}),
            ...(subjectName ? { subject: subjectName } : {}),
            code: input.code,
            type: input.type,
            stem: input.stem,
            points: input.points,
            ...(input.tolerance !== undefined && input.tolerance !== null
              ? { tolerance: input.tolerance }
              : {}),
            explanation: input.explanation ?? "",
            options: input.options,
          }),
        },
      );

      if (res?.record_id && res.record_id > 0) {
        await this.db.question.update({
          where: { id: input.id },
          data: { moodleQuestionId: res.record_id },
        });
      }

      return { synced: Boolean(res?.success), moodleId: res?.record_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to push question to Moodle",
      };
    }
  }

  public async findLocalEntityForPush(
    entity: PushableSyncEntity,
    id: string,
  ): Promise<OutboundSyncResult> {
    switch (entity) {
      case "class": {
        const cls = await this.db.classGroup.findUnique({ where: { id } });
        if (!cls) return { synced: false, error: "Kelas tidak ditemukan" };
        return await this.pushClassToMoodle(cls);
      }
      case "student": {
        const usr = await this.db.user.findUnique({ where: { id } });
        if (!usr) return { synced: false, error: "Siswa tidak ditemukan" };
        return await this.pushStudentToMoodle(usr);
      }
      case "subject":
      case "course": {
        const sub = await this.db.subject.findUnique({ where: { id } });
        if (!sub) {
          return { synced: false, error: "Mata pelajaran tidak ditemukan" };
        }
        return await this.pushSubjectToMoodle(sub);
      }
      case "exam": {
        const exam = await this.db.exam.findUnique({ where: { id } });
        if (!exam) return { synced: false, error: "Ujian tidak ditemukan" };
        return await this.pushExamToMoodle(exam);
      }
      case "question": {
        const q = await this.db.question.findUnique({ where: { id } });
        if (!q) return { synced: false, error: "Soal tidak ditemukan" };
        const options = Array.isArray(q.optionsJson)
          ? (q.optionsJson as Array<{ text: string; isCorrect?: boolean }>)
          : [];
        return await this.pushQuestionToMoodle({
          id: q.id,
          moodleQuestionId: q.moodleQuestionId,
          subject: q.subject,
          code: q.code,
          type: q.type,
          stem: q.stem,
          points: q.points,
          tolerance: q.tolerance,
          explanation: q.explanation,
          options,
        });
      }
    }
  }

  public async deleteEntityInMoodle(
    entity: "category" | "course" | "cohort" | "user" | "cbt" | "question",
    moodleId: number,
  ): Promise<OutboundSyncResult> {
    if (!moodleId || moodleId <= 0) {
      return { synced: false, error: "Invalid Moodle ID" };
    }
    try {
      const res = await this.callMoodle<MoodleSyncMasterResponse>(
        "mod_cbt_sync_master",
        {
          action: "delete_entity",
          payload: JSON.stringify({
            entity,
            moodle_id: moodleId,
          }),
        },
      );
      return { synced: Boolean(res?.success), moodleId };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to delete entity in Moodle",
      };
    }
  }

  public async enrollStudentsInMoodle(input: {
    courseName?: string | null;
    moodleCourseId?: number | null;
    moodleCbtId?: number | null;
    cohortMoodleIds?: number[];
    userMoodleIds?: number[];
    roomCode?: string;
    seatPrefix?: string;
  }): Promise<OutboundSyncResult> {
    try {
      let courseId = input.moodleCourseId ?? 0;
      if (courseId <= 1 && input.courseName) {
        const sub = await this.db.subject
          .findFirst({
            where: { name: input.courseName },
            select: { moodleCourseId: true },
          })
          .catch(() => null);
        if (sub?.moodleCourseId && sub.moodleCourseId > 1) {
          courseId = sub.moodleCourseId;
        }
      }

      const res = await this.callMoodle<MoodleManageGroupsResponse>(
        "mod_cbt_manage_groups",
        {
          action: "enroll_students",
          payload: JSON.stringify({
            course_id: courseId,
            course_name: input.courseName ?? "",
            cbt_id: input.moodleCbtId ?? 0,
            cohort_ids: (input.cohortMoodleIds ?? []).filter((id) => id > 0),
            user_ids: (input.userMoodleIds ?? []).filter((id) => id > 0),
            room_code: input.roomCode ?? "LAB-01",
            seat_prefix: input.seatPrefix ?? "M",
          }),
        },
      );

      return { synced: Boolean(res?.success), moodleId: res?.record_id };
    } catch (err) {
      return {
        synced: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to enroll students in Moodle",
      };
    }
  }

  public async pushPendingAttemptsToMoodle(): Promise<AttemptPushSummary> {
    let synced = 0;
    let failed = 0;

    if (typeof this.db.attempt?.findMany !== "function") {
      return { synced: 0, failed: 0, offline: false };
    }

    try {
      const pendingAttempts = await this.db.attempt.findMany({
        where: {
          status: "SUBMITTED",
          syncedToMoodle: false,
        },
        include: {
          exam: {
            select: {
              id: true,
              moodleCbtId: true,
              title: true,
              courseName: true,
              durationSeconds: true,
              maxStrikes: true,
              activeToken: true,
              timeOpen: true,
              timeClose: true,
            },
          },
          user: {
            select: {
              id: true,
              moodleUserId: true,
              username: true,
              fullName: true,
              role: true,
              classGroupId: true,
              isActive: true,
            },
          },
          violationLogs: {
            select: {
              eventType: true,
              details: true,
              createdAt: true,
            },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { finishedAt: "asc" },
        take: 50,
      });

      for (const att of pendingAttempts) {
        let moodleCbtId = att.exam?.moodleCbtId ?? 0;
        if (att.exam && (moodleCbtId <= 0 || moodleCbtId >= 900_000)) {
          const examPush = await this.pushExamToMoodle({
            id: att.exam.id,
            moodleCbtId: att.exam.moodleCbtId,
            title: att.exam.title,
            courseName: att.exam.courseName,
            durationSeconds: att.exam.durationSeconds,
            maxStrikes: att.exam.maxStrikes,
            activeToken: att.exam.activeToken,
            timeOpen: att.exam.timeOpen,
            timeClose: att.exam.timeClose,
          });
          if (!examPush.synced && isMoodleUnreachableError(examPush.error)) {
            return { synced, failed: failed + 1, offline: true };
          }
          if (examPush.moodleId && examPush.moodleId > 0) {
            moodleCbtId = examPush.moodleId;
          }
        }

        let moodleUserId = att.user?.moodleUserId ?? 0;
        if (att.user && moodleUserId <= 0) {
          const userPush = await this.pushStudentToMoodle({
            id: att.user.id,
            moodleUserId: att.user.moodleUserId,
            username: att.user.username,
            fullName: att.user.fullName,
            role: att.user.role,
            classGroupId: att.user.classGroupId,
            isActive: att.user.isActive,
          });
          if (!userPush.synced && isMoodleUnreachableError(userPush.error)) {
            return { synced, failed: failed + 1, offline: true };
          }
          if (userPush.moodleId && userPush.moodleId > 0) {
            moodleUserId = userPush.moodleId;
          }
        }

        try {
          const finishDate = att.finishedAt ?? att.updatedAt ?? new Date();
          const res = await this.callMoodle<MoodleSyncMasterResponse>(
            "mod_cbt_sync_master",
            {
              action: "push_attempt_result",
              payload: JSON.stringify({
                moodle_attempt_id: att.moodleAttemptId ?? 0,
                moodle_cbt_id: moodleCbtId,
                exam_title: att.exam?.title ?? "",
                moodle_user_id: moodleUserId,
                username: att.user?.username ?? "",
                status: att.status,
                timestart: Math.floor(att.startedAt.getTime() / 1000),
                timefinish: Math.floor(finishDate.getTime() / 1000),
                extra_time: att.extraTimeSeconds,
                strike_count: att.strikeCount,
                device_hash: att.deviceHash,
                ip_address: att.ipAddress,
                question_order: att.questionOrder ?? [],
                answers_json: att.answersJson ?? {},
                sync_version: att.syncVersion,
                sumgrades: att.finalScore ?? 0,
                violation_logs: (att.violationLogs ?? []).map((v) => ({
                  event_type: v.eventType,
                  details: v.details ?? {},
                  timecreated: Math.floor(v.createdAt.getTime() / 1000),
                })),
              }),
            },
          );

          if (res?.success) {
            await this.db.attempt.update({
              where: { id: att.id },
              data: {
                syncedToMoodle: true,
                ...(res.record_id && res.record_id > 0
                  ? { moodleAttemptId: res.record_id }
                  : {}),
              },
            });
            synced++;
          } else {
            failed++;
          }
        } catch (err) {
          failed++;
          const msg = err instanceof Error ? err.message : String(err);
          if (isMoodleUnreachableError(msg)) {
            return { synced, failed, offline: true };
          }
        }
      }

      return { synced, failed, offline: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        synced,
        failed: failed + 1,
        offline: isMoodleUnreachableError(msg),
      };
    }
  }

  public async getPendingOutboundCounts(): Promise<PendingOutboundCounts> {
    const safeCount = async (fn?: () => Promise<number>): Promise<number> => {
      if (!fn) return 0;
      try {
        return await fn();
      } catch {
        return 0;
      }
    };

    const [subjects, classes, users, exams, questions, submittedAttempts] =
      await Promise.all([
        safeCount(
          typeof this.db.subject?.count === "function"
            ? () => this.db.subject.count({ where: { moodleCourseId: null } })
            : undefined,
        ),
        safeCount(
          typeof this.db.classGroup?.count === "function"
            ? () => this.db.classGroup.count({ where: { moodleId: null } })
            : undefined,
        ),
        safeCount(
          typeof this.db.user?.count === "function"
            ? () =>
                this.db.user.count({
                  where: { moodleUserId: null, isActive: true },
                })
            : undefined,
        ),
        safeCount(
          typeof this.db.exam?.count === "function"
            ? () =>
                this.db.exam.count({
                  where: {
                    OR: [
                      { moodleCbtId: { lte: 0 } },
                      { moodleCbtId: { gte: 900_000 } },
                    ],
                  },
                })
            : undefined,
        ),
        safeCount(
          typeof this.db.question?.count === "function"
            ? () =>
                this.db.question.count({ where: { moodleQuestionId: null } })
            : undefined,
        ),
        safeCount(
          typeof this.db.attempt?.count === "function"
            ? () =>
                this.db.attempt.count({
                  where: { status: "SUBMITTED", syncedToMoodle: false },
                })
            : undefined,
        ),
      ]);

    return {
      subjects,
      classes,
      users,
      exams,
      questions,
      submittedAttempts,
    };
  }

  public async pushPendingLocalToMoodle(): Promise<void> {
    try {
      if (typeof this.db.subject?.findMany === "function") {
        const pendingSubjects = await this.db.subject.findMany({
          where: { moodleCourseId: null },
          take: 50,
        });
        for (const sub of pendingSubjects) {
          const res = await this.pushSubjectToMoodle(sub);
          if (!res.synced && isMoodleUnreachableError(res.error)) return;
        }
      }

      if (typeof this.db.classGroup?.findMany === "function") {
        const pendingClasses = await this.db.classGroup.findMany({
          where: { moodleId: null },
          take: 50,
        });
        for (const cls of pendingClasses) {
          const res = await this.pushClassToMoodle(cls);
          if (!res.synced && isMoodleUnreachableError(res.error)) return;
        }
      }

      if (typeof this.db.user?.findMany === "function") {
        const pendingUsers = await this.db.user.findMany({
          where: { moodleUserId: null, isActive: true },
          take: 50,
        });
        for (const u of pendingUsers) {
          const res = await this.pushStudentToMoodle(u);
          if (!res.synced && isMoodleUnreachableError(res.error)) return;
        }
      }

      if (typeof this.db.exam?.findMany === "function") {
        const pendingExams = await this.db.exam.findMany({
          where: {
            OR: [
              { moodleCbtId: { lte: 0 } },
              { moodleCbtId: { gte: 900_000 } },
            ],
          },
          take: 50,
        });
        for (const exam of pendingExams) {
          const res = await this.pushExamToMoodle(exam);
          if (!res.synced && isMoodleUnreachableError(res.error)) return;
        }
      }

      if (typeof this.db.question?.findMany === "function") {
        const pendingQuestions = await this.db.question.findMany({
          where: { moodleQuestionId: null },
          take: 50,
        });
        for (const q of pendingQuestions) {
          const options = Array.isArray(q.optionsJson)
            ? (q.optionsJson as Array<{ text: string; isCorrect?: boolean }>)
            : [];
          const res = await this.pushQuestionToMoodle({
            id: q.id,
            moodleQuestionId: q.moodleQuestionId,
            subject: q.subject,
            code: q.code,
            type: q.type,
            stem: q.stem,
            points: q.points,
            tolerance: q.tolerance,
            explanation: q.explanation,
            options,
          });
          if (!res.synced && isMoodleUnreachableError(res.error)) return;
        }
      }

      await this.pushPendingAttemptsToMoodle();
    } catch {
      // Never block inbound pull if outbound pre-push encounters offline Moodle
    }
  }
}
