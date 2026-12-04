import Dexie, { type Table } from "dexie";

export interface VaultAnswerRecord {
  id?: string; // composite key: `${attemptId}:${questionId}`
  attemptId: string | number;
  questionId: number;
  answer: string | string[] | Record<string, string> | boolean | number | null;
  flagged: boolean;
  updatedAt: number;
  synced: boolean;
}

export interface VaultAttemptMeta {
  attemptId: string | number;
  examId: string | number;
  timeStart: number;
  durationSeconds: number;
  extraTimeSeconds: number;
  maxStrikes: number;
  strikeCount: number;
  status: string;
  syncVersion: number;
  lastSyncedAt?: number;
  lastServerTime?: number;
}

export interface VaultExamSnapshotRecord {
  examId: string;
  snapshot: unknown;
  savedAt: number;
}

export interface VaultPendingViolationRecord {
  id?: number;
  attemptId: string;
  eventType: string;
  durationMs?: number;
  details?: Record<string, unknown>;
  createdAt: number;
}

export interface VaultPendingSubmissionRecord {
  attemptId: string;
  requestedAt: number;
  lastError?: string;
}

export class DexieAttemptVault extends Dexie {
  public answers!: Table<VaultAnswerRecord, string>;
  public attemptMeta!: Table<VaultAttemptMeta, string | number>;
  public examSnapshots!: Table<VaultExamSnapshotRecord, string>;
  public pendingViolations!: Table<VaultPendingViolationRecord, number>;
  public pendingSubmissions!: Table<VaultPendingSubmissionRecord, string>;

  constructor(databaseName = "AksaventraCbtVault") {
    super(databaseName);

    this.version(1).stores({
      answers: "id, attemptId, questionId, synced, updatedAt",
      attemptMeta: "attemptId, examId, status, syncVersion",
    });

    this.version(2).stores({
      answers: "id, attemptId, questionId, synced, updatedAt",
      attemptMeta: "attemptId, examId, status, syncVersion",
      examSnapshots: "examId, savedAt",
      pendingViolations: "++id, attemptId, createdAt",
      pendingSubmissions: "attemptId, requestedAt",
    });
  }

  public getCompositeId(
    attemptId: string | number,
    questionId: number,
  ): string {
    return `${attemptId}:${questionId}`;
  }

  public async saveAnswer(
    attemptId: string | number,
    questionId: number,
    answer:
      | string
      | string[]
      | Record<string, string>
      | boolean
      | number
      | null,
    flagged = false,
  ): Promise<void> {
    const id = this.getCompositeId(attemptId, questionId);
    await this.answers.put({
      id,
      attemptId,
      questionId,
      answer,
      flagged,
      updatedAt: Date.now(),
      synced: false,
    });
  }

  public async getUnsyncedAnswers(
    attemptId: string | number,
  ): Promise<VaultAnswerRecord[]> {
    return await this.answers
      .where("attemptId")
      .equals(attemptId)
      .filter((rec) => !rec.synced)
      .toArray();
  }

  public async markAnswersAsSynced(
    attemptId: string | number,
    questionIds: number[],
  ): Promise<void> {
    const ids = questionIds.map((qid) => this.getCompositeId(attemptId, qid));
    await this.transaction("rw", this.answers, async () => {
      for (const id of ids) {
        await this.answers.update(id, { synced: true });
      }
    });
  }

  public async getAllAnswers(
    attemptId: string | number,
  ): Promise<VaultAnswerRecord[]> {
    return await this.answers.where("attemptId").equals(attemptId).toArray();
  }

  public async saveAttemptMeta(meta: VaultAttemptMeta): Promise<void> {
    await this.attemptMeta.put(meta);
  }

  public async getAttemptMeta(
    attemptId: string | number,
  ): Promise<VaultAttemptMeta | undefined> {
    return await this.attemptMeta.get(attemptId);
  }

  public async saveExamSnapshot(
    examId: string,
    snapshot: unknown,
  ): Promise<void> {
    await this.examSnapshots.put({
      examId,
      snapshot,
      savedAt: Date.now(),
    });
  }

  public async getExamSnapshot<T = unknown>(
    examId: string,
  ): Promise<T | undefined> {
    const record = await this.examSnapshots.get(examId);
    return record ? (record.snapshot as T) : undefined;
  }

  public async queueViolation(
    record: Omit<VaultPendingViolationRecord, "id" | "createdAt"> & {
      createdAt?: number;
    },
  ): Promise<number> {
    return await this.pendingViolations.add({
      ...record,
      createdAt: record.createdAt ?? Date.now(),
    });
  }

  public async getPendingViolations(
    attemptId: string,
  ): Promise<VaultPendingViolationRecord[]> {
    return await this.pendingViolations
      .where("attemptId")
      .equals(attemptId)
      .sortBy("createdAt");
  }

  public async deletePendingViolations(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await this.pendingViolations.bulkDelete(ids);
  }

  public async markSubmissionPending(
    attemptId: string,
    lastError?: string,
  ): Promise<void> {
    await this.pendingSubmissions.put({
      attemptId,
      requestedAt: Date.now(),
      lastError,
    });
  }

  public async getPendingSubmission(
    attemptId: string,
  ): Promise<VaultPendingSubmissionRecord | undefined> {
    return await this.pendingSubmissions.get(attemptId);
  }

  public async clearPendingSubmission(attemptId: string): Promise<void> {
    await this.pendingSubmissions.delete(attemptId);
  }

  public async clearAttempt(attemptId: string | number): Promise<void> {
    const attemptKey = String(attemptId);
    await this.transaction(
      "rw",
      [
        this.answers,
        this.attemptMeta,
        this.pendingViolations,
        this.pendingSubmissions,
      ],
      async () => {
        await this.answers.where("attemptId").equals(attemptId).delete();
        await this.attemptMeta.delete(attemptId);
        await this.pendingViolations
          .where("attemptId")
          .equals(attemptKey)
          .delete();
        await this.pendingSubmissions.delete(attemptKey);
      },
    );
  }
}

export const vault = new DexieAttemptVault();
