import type { BaseUseCase } from "@/core/base/BaseUseCase";
import { Result } from "@/core/base/Result";
import type { AppError } from "@/core/errors/AppError";
import type {
  SyncCounts,
  SyncResult,
  TriggerSyncInput,
} from "../../domain/dto/SyncDTO";
import type { SyncRepositoryInterface } from "../../domain/interfaces/SyncRepositoryInterface";

function emptyCounts(): SyncCounts {
  return {
    courses: 0,
    classes: 0,
    students: 0,
    exams: 0,
    questions: 0,
  };
}

export class PullMoodleMasterDataUseCase
  implements BaseUseCase<TriggerSyncInput, SyncResult, AppError>
{
  constructor(private readonly syncRepository: SyncRepositoryInterface) {}

  public async execute(
    input: TriggerSyncInput = { entity: "all" },
  ): Promise<Result<SyncResult, AppError>> {
    const entity = input.entity ?? "all";
    const counts = emptyCounts();
    const errors: string[] = [];

    try {
      switch (entity) {
        case "category": {
          const payload =
            await this.syncRepository.pullFromMoodle("pull_categories");
          if (typeof this.syncRepository.upsertCategories === "function") {
            await this.syncRepository.upsertCategories(
              payload.categories ?? [],
            );
          }
          break;
        }
        case "course": {
          const payload =
            await this.syncRepository.pullFromMoodle("pull_courses");
          if (
            Array.isArray(payload.categories) &&
            payload.categories.length > 0 &&
            typeof this.syncRepository.upsertCategories === "function"
          ) {
            await this.syncRepository.upsertCategories(payload.categories);
          }
          counts.courses = await this.syncRepository.upsertCourses(
            payload.courses ?? [],
          );
          break;
        }
        case "cohort": {
          const payload =
            await this.syncRepository.pullFromMoodle("pull_classes");
          counts.classes = await this.syncRepository.upsertClasses(
            payload.classes ?? [],
          );
          break;
        }
        case "user":
        case "cohort_member": {
          const payload =
            await this.syncRepository.pullFromMoodle("pull_students");
          counts.students = await this.syncRepository.upsertStudents(
            payload.students ?? [],
          );
          break;
        }
        case "cbt": {
          const payload =
            await this.syncRepository.pullFromMoodle("pull_exams");
          if (Array.isArray(payload.errors) && payload.errors.length > 0) {
            errors.push(...payload.errors);
          }
          if (Array.isArray(payload.students) && payload.students.length > 0) {
            counts.students = await this.syncRepository.upsertStudents(
              payload.students,
            );
          }
          if (
            Array.isArray(payload.questions) &&
            payload.questions.length > 0
          ) {
            counts.questions = await this.syncRepository.upsertQuestions(
              payload.questions,
            );
          }
          const mergedExams = await this.mergeQuizFallbackIfNeeded(
            payload.exams ?? [],
            [],
          );
          const hydratedExams = await this.hydrateExamEnrollmentsIfNeeded(
            mergedExams,
            payload.courses ?? [],
            payload.students ?? [],
          );
          counts.exams = await this.syncRepository.upsertExams(hydratedExams);
          const examErrors =
            this.syncRepository.getLastExamSyncErrors?.() ?? [];
          if (examErrors.length > 0) {
            errors.push(...examErrors);
          }
          break;
        }
        case "question": {
          const payload =
            await this.syncRepository.pullFromMoodle("pull_questions");
          counts.questions = await this.syncRepository.upsertQuestions(
            payload.questions ?? [],
          );
          break;
        }
        default: {
          const payload = await this.syncRepository.pullFromMoodle("pull_all");
          if (Array.isArray(payload.errors) && payload.errors.length > 0) {
            errors.push(...payload.errors);
          }

          const runStep = async (
            label: string,
            fn: () => Promise<number>,
          ): Promise<number> => {
            try {
              return await fn();
            } catch (stepErr) {
              errors.push(
                `${label}: ${stepErr instanceof Error ? stepErr.message : "Sync step failed"}`,
              );
              return 0;
            }
          };

          if (
            Array.isArray(payload.categories) &&
            payload.categories.length > 0 &&
            typeof this.syncRepository.upsertCategories === "function"
          ) {
            await runStep(
              "categories",
              () =>
                this.syncRepository.upsertCategories?.(
                  payload.categories ?? [],
                ) ?? Promise.resolve(0),
            );
          }
          counts.courses = await runStep("courses", () =>
            this.syncRepository.upsertCourses(payload.courses ?? []),
          );
          counts.classes = await runStep("classes", () =>
            this.syncRepository.upsertClasses(payload.classes ?? []),
          );
          counts.students = await runStep("students", () =>
            this.syncRepository.upsertStudents(payload.students ?? []),
          );
          counts.questions = await runStep("questions", () =>
            this.syncRepository.upsertQuestions(payload.questions ?? []),
          );
          const courseIds = (payload.courses ?? [])
            .map((c) => Number(c.id))
            .filter((id) => Number.isInteger(id) && id > 0);
          const mergedExams = await this.mergeQuizFallbackIfNeeded(
            payload.exams ?? [],
            courseIds,
          );
          const hydratedExams = await this.hydrateExamEnrollmentsIfNeeded(
            mergedExams,
            payload.courses ?? [],
            payload.students ?? [],
          );
          counts.exams = await runStep("exams", () =>
            this.syncRepository.upsertExams(hydratedExams),
          );
          const examErrors =
            this.syncRepository.getLastExamSyncErrors?.() ?? [];
          if (examErrors.length > 0) {
            errors.push(...examErrors);
          }
          break;
        }
      }
    } catch (err) {
      errors.push(
        err instanceof Error
          ? err.message
          : "Failed to pull master data from Moodle",
      );
    }

    return Result.ok({
      success: errors.length === 0,
      counts,
      syncedAt: new Date().toISOString(),
      errors,
    });
  }

  private async mergeQuizFallbackIfNeeded(
    exams: NonNullable<
      import("../../domain/dto/SyncDTO").MoodlePullPayload["exams"]
    >,
    courseIds: number[],
  ) {
    if (typeof this.syncRepository.pullMoodleQuizzesFallback !== "function") {
      return exams;
    }

    // If Moodle mod_cbt already supports native quiz mirroring (items carry source_type), skip fallback call
    const pluginSupportsQuizMirror = exams.some(
      (e) =>
        e.source_type === "quiz" ||
        e.source_type === "cbt" ||
        (typeof e.moodle_quiz_id === "number" && e.moodle_quiz_id > 0),
    );
    if (pluginSupportsQuizMirror) {
      return exams;
    }

    const fallbackQuizzes =
      await this.syncRepository.pullMoodleQuizzesFallback(courseIds);
    if (fallbackQuizzes.length === 0) {
      return exams;
    }

    const existingKeys = new Set(
      exams.map(
        (e) =>
          `${Number(e.course_id || 0)}::${String(e.title || "")
            .trim()
            .toLowerCase()}`,
      ),
    );
    const merged = [...exams];
    for (const fq of fallbackQuizzes) {
      const key = `${Number(fq.course_id || 0)}::${String(fq.title || "")
        .trim()
        .toLowerCase()}`;
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        merged.push(fq);
      }
    }
    return merged;
  }

  /**
   * Merges course student enrollments from courses, students, exams, and Moodle's built-in
   * core_enrol_get_enrolled_users fallback so every student enrolled in a Moodle course
   * automatically populates the corresponding exam roster in Aksaventra CBT.
   */
  private async hydrateExamEnrollmentsIfNeeded(
    exams: NonNullable<
      import("../../domain/dto/SyncDTO").MoodlePullPayload["exams"]
    >,
    courses: NonNullable<
      import("../../domain/dto/SyncDTO").MoodlePullPayload["courses"]
    >,
    students: NonNullable<
      import("../../domain/dto/SyncDTO").MoodlePullPayload["students"]
    >,
  ) {
    if (exams.length === 0) {
      return exams;
    }

    const courseStudentsMap = new Map<number, Set<number>>();
    const addEnrollment = (courseId: number, userId: number) => {
      if (!Number.isInteger(courseId) || courseId <= 1) return;
      if (!Number.isInteger(userId) || userId <= 0) return;
      let set = courseStudentsMap.get(courseId);
      if (!set) {
        set = new Set<number>();
        courseStudentsMap.set(courseId, set);
      }
      set.add(userId);
    };

    let hasNativeEnrollmentPayload = false;

    for (const c of courses) {
      if (Array.isArray(c.enrolled_user_ids)) {
        hasNativeEnrollmentPayload = true;
        const cid = Math.trunc(Number(c.id));
        for (const uid of c.enrolled_user_ids) {
          addEnrollment(cid, Math.trunc(Number(uid)));
        }
      }
    }

    for (const s of students) {
      if (Array.isArray(s.enrolled_course_ids)) {
        hasNativeEnrollmentPayload = true;
        const role = (s.role || "STUDENT").toUpperCase();
        if (role === "STUDENT" && s.username?.toLowerCase() !== "admin") {
          const uid = Math.trunc(Number(s.user_id));
          for (const cid of s.enrolled_course_ids) {
            addEnrollment(Math.trunc(Number(cid)), uid);
          }
        }
      }
    }

    for (const ex of exams) {
      if (Array.isArray(ex.enrolled_user_ids)) {
        hasNativeEnrollmentPayload = true;
      }
    }

    if (
      !hasNativeEnrollmentPayload &&
      typeof this.syncRepository.pullCourseEnrollmentsFallback === "function"
    ) {
      const uniqueCourseIds = Array.from(
        new Set(
          exams
            .map((e) => Math.trunc(Number(e.course_id || 0)))
            .filter((cid) => cid > 1),
        ),
      );
      if (uniqueCourseIds.length > 0) {
        const fallbackMap =
          await this.syncRepository.pullCourseEnrollmentsFallback(
            uniqueCourseIds,
          );
        for (const [cidStr, uids] of Object.entries(fallbackMap)) {
          const cid = Number.parseInt(cidStr, 10);
          for (const uid of uids) {
            addEnrollment(cid, Math.trunc(Number(uid)));
          }
        }
      }
    }

    return exams.map((ex) => {
      const cid = Math.trunc(Number(ex.course_id || 0));
      const fromCourse = courseStudentsMap.get(cid);
      const hasExplicitExamList = Array.isArray(ex.enrolled_user_ids);

      if (!fromCourse && !hasExplicitExamList && !Array.isArray(ex.roster)) {
        return ex;
      }

      const mergedIds = new Set<number>();
      if (fromCourse) {
        for (const uid of fromCourse) {
          mergedIds.add(uid);
        }
      }
      if (Array.isArray(ex.enrolled_user_ids)) {
        for (const uid of ex.enrolled_user_ids) {
          const n = Math.trunc(Number(uid));
          if (n > 0) mergedIds.add(n);
        }
      }
      if (Array.isArray(ex.roster)) {
        for (const r of ex.roster) {
          const n = Math.trunc(Number(r.user_id));
          if (n > 0) mergedIds.add(n);
        }
      }

      return {
        ...ex,
        enrolled_user_ids: Array.from(mergedIds),
      };
    });
  }
}
