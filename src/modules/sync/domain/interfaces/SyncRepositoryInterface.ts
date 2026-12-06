import type {
  AttemptPushSummary,
  MoodlePullPayload,
  OutboundSyncResult,
  PendingOutboundCounts,
  PushableSyncEntity,
  SyncEntityType,
} from "../dto/SyncDTO";

export interface SyncRepositoryInterface {
  pullFromMoodle(action: string): Promise<MoodlePullPayload>;
  upsertCategories?(
    categories: NonNullable<MoodlePullPayload["categories"]>,
  ): Promise<number>;
  upsertCourses(
    courses: NonNullable<MoodlePullPayload["courses"]>,
  ): Promise<number>;
  upsertClasses(
    classes: NonNullable<MoodlePullPayload["classes"]>,
  ): Promise<number>;
  upsertStudents(
    students: NonNullable<MoodlePullPayload["students"]>,
  ): Promise<number>;
  upsertExams(exams: NonNullable<MoodlePullPayload["exams"]>): Promise<number>;
  upsertQuestions(
    questions: NonNullable<MoodlePullPayload["questions"]>,
  ): Promise<number>;
  deleteEntity(entity: SyncEntityType, objectId: number): Promise<void>;

  pushClassToMoodle(input: {
    id: string;
    moodleId?: number | null;
    name: string;
    code?: string | null;
    description?: string | null;
  }): Promise<OutboundSyncResult>;

  pushStudentToMoodle(input: {
    id: string;
    moodleUserId?: number | null;
    username: string;
    fullName: string;
    password?: string;
    classGroupId?: string | null;
    isActive?: boolean;
    replaceCohort?: boolean;
  }): Promise<OutboundSyncResult>;

  pushCategoryToMoodle?(input: {
    id: string;
    moodleCategoryId?: number | null;
    name: string;
    idNumber?: string | null;
    parentId?: string | null;
    parentMoodleId?: number | null;
    isVisible?: boolean;
  }): Promise<OutboundSyncResult>;

  pushSubjectToMoodle(input: {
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
  }): Promise<OutboundSyncResult>;

  pushExamToMoodle(input: {
    id: string;
    moodleCbtId?: number;
    title: string;
    courseName?: string;
    durationSeconds: number;
    maxStrikes: number;
    activeToken: string;
    timeOpen: Date;
    timeClose: Date;
  }): Promise<OutboundSyncResult>;

  pushQuestionToMoodle(input: {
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
  }): Promise<OutboundSyncResult>;

  deleteEntityInMoodle?(
    entity: "category" | "course" | "cohort" | "user" | "cbt" | "question",
    moodleId: number,
  ): Promise<OutboundSyncResult>;

  enrollStudentsInMoodle?(input: {
    courseName?: string | null;
    moodleCourseId?: number | null;
    moodleCbtId?: number | null;
    cohortMoodleIds?: number[];
    userMoodleIds?: number[];
    roomCode?: string;
    seatPrefix?: string;
  }): Promise<OutboundSyncResult>;

  findLocalEntityForPush(
    entity: PushableSyncEntity,
    id: string,
  ): Promise<OutboundSyncResult>;

  pushPendingLocalToMoodle?(): Promise<void>;
  pushPendingAttemptsToMoodle?(): Promise<AttemptPushSummary>;
  getPendingOutboundCounts?(): Promise<PendingOutboundCounts>;
  pullMoodleQuizzesFallback?(
    courseIds?: number[],
  ): Promise<NonNullable<MoodlePullPayload["exams"]>>;
  pullCourseEnrollmentsFallback?(
    courseIds: number[],
  ): Promise<Record<number, number[]>>;
  getLastExamSyncErrors?(): string[];
}
