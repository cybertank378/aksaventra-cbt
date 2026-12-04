export type SyncEntityType =
  | "user"
  | "cohort"
  | "cohort_member"
  | "course"
  | "cbt"
  | "question"
  | "all";

export type SyncActionType =
  | "created"
  | "updated"
  | "deleted"
  | "added"
  | "removed"
  | "manual";

export interface MoodleWebhookPayload {
  entity: SyncEntityType;
  action: SyncActionType;
  objectId: number;
  extra?: Record<string, unknown>;
  timestamp?: number;
}

export interface SyncCounts {
  courses: number;
  classes: number;
  students: number;
  exams: number;
  questions: number;
}

export interface SyncResult {
  success: boolean;
  counts: SyncCounts;
  syncedAt: string;
  errors: string[];
}

export interface OutboundSyncResult {
  synced: boolean;
  moodleId?: number;
  error?: string;
}

export interface TriggerSyncInput {
  entity?: SyncEntityType;
}

export type PushableSyncEntity =
  | "class"
  | "student"
  | "subject"
  | "course"
  | "exam"
  | "question";

export type PushEntityInput =
  | {
      type: "class";
      data: {
        id: string;
        moodleId?: number | null;
        name: string;
        code?: string | null;
        description?: string | null;
      };
    }
  | {
      type: "student";
      data: {
        id: string;
        moodleUserId?: number | null;
        username: string;
        fullName: string;
        password?: string;
        role?: string;
        classGroupId?: string | null;
        isActive?: boolean;
        replaceCohort?: boolean;
      };
    }
  | {
      type: "subject";
      data: {
        id: string;
        moodleCourseId?: number | null;
        name: string;
        shortName?: string | null;
        description?: string | null;
        isVisible?: boolean;
      };
    }
  | {
      type: "exam";
      data: {
        id: string;
        moodleCbtId?: number;
        title: string;
        courseName?: string;
        durationSeconds: number;
        maxStrikes: number;
        activeToken: string;
        timeOpen: Date;
        timeClose: Date;
      };
    }
  | {
      type: "question";
      data: {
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
      };
    };

export interface PendingOutboundCounts {
  subjects: number;
  classes: number;
  users: number;
  exams: number;
  questions: number;
  submittedAttempts: number;
}

export interface AttemptPushSummary {
  synced: number;
  failed: number;
  offline: boolean;
}

export interface SyncWorkerStatus {
  started: boolean;
  isSyncing: boolean;
  intervalMs: number;
  lastSyncedAt: string | null;
  lastOutboundSyncedAt?: string | null;
  moodleOnline?: boolean;
  consecutiveFailures?: number;
  pendingOutbound?: PendingOutboundCounts;
  lastResult: SyncResult | null;
  lastError: string | null;
}

export interface MoodlePullPayload {
  courses?: Array<{
    id: number;
    name: string;
    short_name?: string;
    description?: string;
    is_visible?: boolean | number;
    visible?: boolean | number;
    category_id?: number;
    category_name?: string;
  }>;
  classes?: Array<{
    id: number;
    name: string;
    code?: string;
    description?: string;
    student_count?: number;
  }>;
  students?: Array<{
    user_id: number;
    username: string;
    full_name: string;
    email?: string;
    password_hash?: string;
    role?: "ADMIN" | "TEACHER" | "PROCTOR" | "STUDENT";
    moodle_roles?: string;
    class_id?: number;
    class_name?: string;
  }>;
  exams?: Array<{
    id: number;
    course_id: number;
    course_name: string;
    title: string;
    intro?: string;
    time_open: number;
    time_close: number;
    duration_seconds: number;
    max_strikes: number;
    active_token?: string;
    token_expiry?: number;
    moodle_quiz_id?: number;
    source_type?: "cbt" | "quiz";
    question_ids?: number[];
  }>;
  questions?: Array<{
    id: number;
    course_id?: number;
    code?: string;
    name?: string;
    subject?: string;
    grade_level?: string;
    type: string;
    stem: string;
    points?: number;
    tolerance?: number | null;
    explanation?: string;
    options?: Array<{
      id: string;
      label: string;
      text: string;
      isCorrect?: boolean;
    }>;
  }>;
  errors?: string[];
}
