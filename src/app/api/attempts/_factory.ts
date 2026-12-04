import { AttemptService } from "@/modules/attempts/application/service/AttemptService";
import { SubmitAttemptUseCase } from "@/modules/attempts/application/usecases/SubmitAttemptUseCase";
import { AttemptController } from "@/modules/attempts/infrastructure/AttemptController";
import { AttemptRepository } from "@/modules/attempts/infrastructure/AttemptRepository";
import { ExamRepository } from "@/modules/exams/infrastructure/ExamRepository";
import { moodleSyncService } from "@/modules/sync/application/MoodleSyncService";

export function createAttemptController(): AttemptController {
  const attemptRepo = new AttemptRepository();
  const examRepo = new ExamRepository();
  const submitAttemptUseCase = new SubmitAttemptUseCase(
    attemptRepo,
    examRepo,
    () => moodleSyncService.pushPendingAttemptsToMoodle(),
  );
  const attemptService = new AttemptService(attemptRepo, examRepo, {
    submitAttemptUseCase,
  });
  return new AttemptController(attemptService);
}

export const attemptController = createAttemptController();
