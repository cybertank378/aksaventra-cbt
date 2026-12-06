import type { Prisma } from "@prisma/client";
import { prisma as defaultPrisma, type PrismaClient } from "@/libs/prisma";
import { moodleSyncService } from "@/modules/sync/application/MoodleSyncService";
import type {
  QuestionItemDTO,
  StudentAvailableExamDTO,
} from "../domain/dto/ExamSnapshotDTO";
import { ExamEntity } from "../domain/entities/ExamEntity";
import { QuestionItemEntity } from "../domain/entities/QuestionItemEntity";
import type { ExamRepositoryInterface } from "../domain/interfaces/ExamRepositoryInterface";

export class ExamRepository implements ExamRepositoryInterface {
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  private mapToEntity(exam: {
    id: string;
    moodleCbtId: number;
    title: string;
    courseName: string;
    durationSeconds: number;
    maxStrikes: number;
    sebRequired: boolean;
    sebConfigKey: string | null;
    activeToken: string;
    tokenExpiresAt: Date;
    snapshotHash: string | null;
    questionsJson: unknown;
    timeOpen: Date;
    timeClose: Date;
    createdAt: Date;
    updatedAt: Date;
  }): ExamEntity {
    const rawQuestions = Array.isArray(exam.questionsJson)
      ? (exam.questionsJson as QuestionItemDTO[])
      : [];
    const questions = rawQuestions.map(
      (q) =>
        new QuestionItemEntity({
          slot: q.slot,
          questionId: q.questionId,
          type: q.type,
          stemHtml: q.stemHtml,
          options: q.options,
        }),
    );

    return new ExamEntity({
      id: exam.id,
      moodleCbtId: exam.moodleCbtId,
      title: exam.title,
      courseName: exam.courseName,
      durationSeconds: exam.durationSeconds,
      maxStrikes: exam.maxStrikes,
      sebRequired: exam.sebRequired,
      sebConfigKey: exam.sebConfigKey,
      activeToken: exam.activeToken,
      tokenExpiresAt: exam.tokenExpiresAt,
      snapshotHash: exam.snapshotHash,
      questions,
      timeOpen: exam.timeOpen,
      timeClose: exam.timeClose,
      createdAt: exam.createdAt,
      updatedAt: exam.updatedAt,
    });
  }

  public async findById(id: string): Promise<ExamEntity | null> {
    const exam = await this.db.exam.findUnique({
      where: { id },
    });
    if (exam) {
      return this.mapToEntity(exam);
    }

    // Fallback when a client route passes an Attempt ID instead of an Exam ID
    const attempt = await this.db.attempt.findUnique({
      where: { id },
      include: { exam: true },
    });
    return attempt?.exam ? this.mapToEntity(attempt.exam) : null;
  }

  public async findByMoodleCbtId(
    moodleCbtId: number,
  ): Promise<ExamEntity | null> {
    const exam = await this.db.exam.findUnique({
      where: { moodleCbtId },
    });
    return exam ? this.mapToEntity(exam) : null;
  }

  private async fetchQuestionCountsByExamId(): Promise<Map<
    string,
    number
  > | null> {
    if (typeof this.db.$queryRawUnsafe !== "function") {
      return null;
    }

    const providerHint = (
      process.env.DATABASE_PROVIDER ||
      process.env.DATABASE_URL ||
      ""
    ).toLowerCase();
    const pgQuery =
      'SELECT "id", CASE WHEN jsonb_typeof("questionsJson"::jsonb) = \'array\' THEN jsonb_array_length("questionsJson"::jsonb) ELSE 0 END AS "cnt" FROM "Exam"';
    const mariaQuery =
      "SELECT id, COALESCE(JSON_LENGTH(questionsJson), 0) AS cnt FROM Exam";
    const queries = providerHint.includes("postgres")
      ? [pgQuery, mariaQuery]
      : [mariaQuery, pgQuery];

    for (const sql of queries) {
      try {
        const rows = (await this.db.$queryRawUnsafe(sql)) as Array<{
          id?: string;
          cnt?: number | bigint | string | null;
        }>;
        if (Array.isArray(rows)) {
          const map = new Map<string, number>();
          for (const row of rows) {
            if (row?.id) {
              const parsed = Number(row.cnt ?? 0);
              map.set(row.id, Number.isFinite(parsed) ? parsed : 0);
            }
          }
          return map;
        }
      } catch {
        // Try fallback SQL dialect or fall back to Prisma JSON field read
      }
    }

    return null;
  }

  public async findAll(): Promise<ExamEntity[]> {
    const countsMap = await this.fetchQuestionCountsByExamId();
    const exams = await this.db.exam.findMany({
      orderBy: { timeOpen: "desc" },
      select: {
        id: true,
        moodleCbtId: true,
        title: true,
        courseName: true,
        durationSeconds: true,
        maxStrikes: true,
        sebRequired: true,
        sebConfigKey: true,
        activeToken: true,
        tokenExpiresAt: true,
        snapshotHash: true,
        timeOpen: true,
        timeClose: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return exams.map(
      (e) =>
        new ExamEntity({
          id: e.id,
          moodleCbtId: e.moodleCbtId,
          title: e.title,
          courseName: e.courseName,
          durationSeconds: e.durationSeconds,
          maxStrikes: e.maxStrikes,
          sebRequired: e.sebRequired,
          sebConfigKey: e.sebConfigKey,
          activeToken: e.activeToken,
          tokenExpiresAt: e.tokenExpiresAt,
          snapshotHash: e.snapshotHash,
          totalQuestions: countsMap?.get(e.id) ?? 0,
          questions: [],
          timeOpen: e.timeOpen,
          timeClose: e.timeClose,
          createdAt: e.createdAt,
          updatedAt: e.updatedAt,
        }),
    );
  }

  public async getAnswerKeys(
    examId: string,
  ): Promise<Record<string, string> | null> {
    const exam = await this.db.exam.findUnique({
      where: { id: examId },
      select: { answerKeysJson: true },
    });
    return (exam?.answerKeysJson as Record<string, string>) || null;
  }

  public async updateRoomToken(
    examId: string,
    token: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.db.exam.update({
      where: { id: examId },
      data: {
        activeToken: token,
        tokenExpiresAt: expiresAt,
      },
    });
  }

  public async updateExamMetadata(
    examId: string,
    params: {
      title?: string;
      courseName?: string;
      durationSeconds?: number;
      maxStrikes?: number;
      sebRequired?: boolean;
      sebConfigKey?: string | null;
      timeOpen?: Date;
      timeClose?: Date;
    },
  ): Promise<ExamEntity> {
    const updated = await this.db.exam.update({
      where: { id: examId },
      data: {
        ...(params.title !== undefined ? { title: params.title } : {}),
        ...(params.courseName !== undefined
          ? { courseName: params.courseName }
          : {}),
        ...(params.durationSeconds !== undefined
          ? { durationSeconds: params.durationSeconds }
          : {}),
        ...(params.maxStrikes !== undefined
          ? { maxStrikes: params.maxStrikes }
          : {}),
        ...(params.sebRequired !== undefined
          ? { sebRequired: params.sebRequired }
          : {}),
        ...(params.sebConfigKey !== undefined
          ? { sebConfigKey: params.sebConfigKey }
          : {}),
        ...(params.timeOpen !== undefined ? { timeOpen: params.timeOpen } : {}),
        ...(params.timeClose !== undefined
          ? { timeClose: params.timeClose }
          : {}),
      },
    });

    const mapped = this.mapToEntity(updated);
    if (process.env.NODE_ENV !== "test") {
      void moodleSyncService.pushExamToMoodle({
        id: mapped.id,
        moodleCbtId: mapped.moodleCbtId,
        title: mapped.title,
        courseName: mapped.courseName,
        durationSeconds: mapped.durationSeconds,
        maxStrikes: mapped.maxStrikes,
        activeToken: mapped.activeToken,
        timeOpen: mapped.timeOpen,
        timeClose: mapped.timeClose,
      });
    }
    return mapped;
  }

  public async save(
    entity: ExamEntity,
    answerKeysJson: Record<string, string> = {},
  ): Promise<ExamEntity> {
    const questionsJson = entity.questions.map((q) => q.toDTO());
    const prismaQuestions = questionsJson as unknown as Prisma.InputJsonValue;
    const prismaAnswerKeys = answerKeysJson as unknown as Prisma.InputJsonValue;

    const saved = await this.db.exam.upsert({
      where: { id: entity.id },
      create: {
        id: entity.id,
        moodleCbtId: entity.moodleCbtId,
        title: entity.title,
        courseName: entity.courseName,
        durationSeconds: entity.durationSeconds,
        maxStrikes: entity.maxStrikes,
        sebRequired: entity.sebRequired,
        sebConfigKey: entity.sebConfigKey,
        activeToken: entity.activeToken,
        tokenExpiresAt: entity.tokenExpiresAt,
        snapshotHash: entity.snapshotHash,
        questionsJson: prismaQuestions,
        answerKeysJson: prismaAnswerKeys,
        timeOpen: entity.timeOpen,
        timeClose: entity.timeClose,
      },
      update: {
        title: entity.title,
        courseName: entity.courseName,
        durationSeconds: entity.durationSeconds,
        maxStrikes: entity.maxStrikes,
        sebRequired: entity.sebRequired,
        sebConfigKey: entity.sebConfigKey,
        activeToken: entity.activeToken,
        tokenExpiresAt: entity.tokenExpiresAt,
        snapshotHash: entity.snapshotHash,
        questionsJson: prismaQuestions,
        answerKeysJson: prismaAnswerKeys,
        timeOpen: entity.timeOpen,
        timeClose: entity.timeClose,
      },
    });

    const mapped = this.mapToEntity(saved);
    if (process.env.NODE_ENV !== "test") {
      void moodleSyncService.pushExamToMoodle({
        id: mapped.id,
        moodleCbtId: mapped.moodleCbtId,
        title: mapped.title,
        courseName: mapped.courseName,
        durationSeconds: mapped.durationSeconds,
        maxStrikes: mapped.maxStrikes,
        activeToken: mapped.activeToken,
        timeOpen: mapped.timeOpen,
        timeClose: mapped.timeClose,
      });
    }
    return mapped;
  }

  public async deleteExam(examId: string): Promise<boolean> {
    try {
      const existing = await this.db.exam.findUnique({
        where: { id: examId },
        select: { moodleCbtId: true },
      });
      await this.db.exam.delete({
        where: { id: examId },
      });
      if (process.env.NODE_ENV !== "test" && existing?.moodleCbtId) {
        void moodleSyncService.deleteEntityInMoodle(
          "cbt",
          existing.moodleCbtId,
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  public async listForStudent(
    userId: string,
  ): Promise<StudentAvailableExamDTO[]> {
    const countsMap = await this.fetchQuestionCountsByExamId();
    const [exams, allSubjects] = await Promise.all([
      this.db.exam.findMany({
        orderBy: [{ timeOpen: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          moodleCbtId: true,
          title: true,
          courseName: true,
          durationSeconds: true,
          maxStrikes: true,
          sebRequired: true,
          timeOpen: true,
          timeClose: true,
          attempts: {
            where: { userId },
            take: 1,
            select: {
              id: true,
              status: true,
              deviceHash: true,
              finalScore: true,
              startedAt: true,
              finishedAt: true,
            },
          },
          _count: {
            select: {
              attempts: true,
            },
          },
        },
      }),
      typeof this.db.subject?.findMany === "function"
        ? this.db.subject
            .findMany({
              select: {
                name: true,
                courseIdNumber: true,
                isVisible: true,
                category: {
                  select: {
                    name: true,
                    isVisible: true,
                    parent: {
                      select: {
                        name: true,
                        isVisible: true,
                      },
                    },
                  },
                },
              },
            })
            .catch(async () =>
              // Graceful fallback if CourseCategory table or columns are not yet migrated
              this.db.subject
                .findMany({
                  select: { name: true, isVisible: true },
                })
                .then((rows) =>
                  rows.map((r) => ({
                    name: r.name,
                    courseIdNumber: null as string | null,
                    isVisible: r.isVisible,
                    category: null as {
                      name: string;
                      isVisible: boolean;
                      parent: { name: string; isVisible: boolean } | null;
                    } | null,
                  })),
                )
                .catch(() => []),
            )
        : Promise.resolve([]),
    ]);

    const hiddenCourseNames = new Set<string>();
    const subjectMetaByName = new Map<
      string,
      {
        courseIdNumber: string | null;
        subcategoryName: string | null;
        parentCategoryName: string | null;
      }
    >();

    for (const s of allSubjects) {
      const key = s.name.trim().toLowerCase();
      const subVisible = s.category ? s.category.isVisible !== false : true;
      const parentVisible = s.category?.parent
        ? s.category.parent.isVisible !== false
        : true;
      const effectiveVisible =
        s.isVisible !== false && subVisible && parentVisible;

      if (!effectiveVisible) {
        hiddenCourseNames.add(key);
      }

      subjectMetaByName.set(key, {
        courseIdNumber: s.courseIdNumber ?? null,
        subcategoryName: s.category?.name ?? null,
        parentCategoryName: s.category?.parent?.name ?? null,
      });
    }

    const visibleExams = exams.filter((exam) => {
      const rawAttempt = exam.attempts[0] ?? null;
      const hasStartedAttempt =
        rawAttempt !== null && rawAttempt.deviceHash !== "unbound";
      if (hasStartedAttempt) return true;

      if (hiddenCourseNames.has(exam.courseName.trim().toLowerCase())) {
        return false;
      }

      // When an exam has an enrolled roster (_count.attempts > 0), only students enrolled in it may see it.
      // Standalone exams with 0 assigned participants remain visible to all students.
      const totalAssigned =
        (exam as { _count?: { attempts?: number } })._count?.attempts ?? 0;
      if (totalAssigned > 0 && exam.attempts.length === 0) {
        return false;
      }

      return true;
    });

    const now = Date.now();
    return visibleExams.map((exam) => {
      const openTime = exam.timeOpen.getTime();
      const closeTime = exam.timeClose.getTime();
      const availabilityStatus: "OPEN" | "UPCOMING" | "CLOSED" =
        now < openTime ? "UPCOMING" : now > closeTime ? "CLOSED" : "OPEN";

      const rawQ = (exam as { questionsJson?: unknown }).questionsJson;
      const totalQuestions =
        countsMap !== null
          ? (countsMap.get(exam.id) ?? 0)
          : Array.isArray(rawQ)
            ? rawQ.length
            : 0;
      const rawAttempt = exam.attempts[0] ?? null;
      const studentAttempt =
        rawAttempt && rawAttempt.deviceHash !== "unbound" ? rawAttempt : null;
      const subjectMeta = subjectMetaByName.get(
        exam.courseName.trim().toLowerCase(),
      );

      return {
        id: exam.id,
        moodleCbtId: exam.moodleCbtId,
        title: exam.title,
        courseName: exam.courseName,
        courseIdNumber: subjectMeta?.courseIdNumber ?? null,
        subcategoryName: subjectMeta?.subcategoryName ?? null,
        parentCategoryName: subjectMeta?.parentCategoryName ?? null,
        durationSeconds: exam.durationSeconds,
        maxStrikes: exam.maxStrikes,
        sebRequired: exam.sebRequired,
        totalQuestions,
        timeOpen: exam.timeOpen.toISOString(),
        timeClose: exam.timeClose.toISOString(),
        availabilityStatus,
        attempt: studentAttempt
          ? {
              id: studentAttempt.id,
              status: studentAttempt.status,
              finalScore: studentAttempt.finalScore,
              startedAt: studentAttempt.startedAt.toISOString(),
              finishedAt: studentAttempt.finishedAt
                ? studentAttempt.finishedAt.toISOString()
                : null,
            }
          : null,
      };
    });
  }
}
