import { Result } from "@/core/base/Result";
import type { AppError } from "@/core/errors/AppError";
import type {
  MoodleWebhookPayload,
  OutboundSyncResult,
  PushableSyncEntity,
  PushEntityInput,
  SyncResult,
  SyncWorkerStatus,
  TriggerSyncInput,
} from "../../domain/dto/SyncDTO";
import type { SyncRepositoryInterface } from "../../domain/interfaces/SyncRepositoryInterface";
import type { SyncWorkerManager } from "../SyncWorker";
import type { HandleMoodleWebhookUseCase } from "../usecases/HandleMoodleWebhookUseCase";
import {
  type ProxyMoodleRequestInput,
  ProxyMoodleRequestUseCase,
  type ProxyMoodleResponse,
} from "../usecases/ProxyMoodleRequestUseCase";
import type { PullMoodleMasterDataUseCase } from "../usecases/PullMoodleMasterDataUseCase";
import type { PushEntityToMoodleUseCase } from "../usecases/PushEntityToMoodleUseCase";

export class SyncService {
  constructor(
    private readonly pullMasterDataUseCase: PullMoodleMasterDataUseCase,
    private readonly handleWebhookUseCase: HandleMoodleWebhookUseCase,
    private readonly pushEntityUseCase: PushEntityToMoodleUseCase,
    private readonly worker?: SyncWorkerManager,
    private readonly syncRepository?: SyncRepositoryInterface,
    private readonly proxyMoodleUseCase: ProxyMoodleRequestUseCase = new ProxyMoodleRequestUseCase(),
  ) {}

  public async pullMasterData(
    input: TriggerSyncInput = { entity: "all" },
  ): Promise<Result<SyncResult, AppError>> {
    if ((!input.entity || input.entity === "all") && this.worker) {
      const workerResult = await this.worker.runOnce();
      return Result.ok(workerResult);
    }
    return await this.pullMasterDataUseCase.execute(input);
  }

  public async syncAllBidirectional(): Promise<Result<SyncResult, AppError>> {
    if (this.worker) {
      const workerResult = await this.worker.runOnce();
      return Result.ok(workerResult);
    }
    await this.syncRepository?.pushPendingLocalToMoodle?.();
    return await this.pullMasterData({ entity: "all" });
  }

  public async handleWebhook(
    payload: MoodleWebhookPayload,
  ): Promise<Result<SyncResult, AppError>> {
    return await this.handleWebhookUseCase.execute(payload);
  }

  public async pushEntity(
    input: PushEntityInput,
  ): Promise<Result<OutboundSyncResult, AppError>> {
    return await this.pushEntityUseCase.execute(input);
  }

  public async pushEntityById(
    entity: PushableSyncEntity,
    id: string,
  ): Promise<Result<OutboundSyncResult, AppError>> {
    return await this.pushEntityUseCase.pushById(entity, id);
  }

  public async proxyMoodleRequest(
    input: ProxyMoodleRequestInput,
  ): Promise<Result<ProxyMoodleResponse, AppError>> {
    return await this.proxyMoodleUseCase.execute(input);
  }

  public getStatus(): SyncWorkerStatus {
    if (this.worker) {
      return this.worker.getStatus();
    }
    return {
      started: false,
      isSyncing: false,
      intervalMs: 60_000,
      lastSyncedAt: null,
      lastOutboundSyncedAt: null,
      moodleOnline: true,
      consecutiveFailures: 0,
      pendingOutbound: {
        subjects: 0,
        classes: 0,
        users: 0,
        exams: 0,
        questions: 0,
        submittedAttempts: 0,
      },
      lastResult: null,
      lastError: null,
    };
  }
}
