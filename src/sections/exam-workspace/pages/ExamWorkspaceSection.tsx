"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type FC, useEffect, useState } from "react";
import { vault } from "@/libs/dexieVault";
import type {
  ExamSnapshotDTO,
  QuestionItemDTO,
} from "@/modules/exams/domain/dto/ExamSnapshotDTO";
import { useExamApi } from "@/modules/exams/presentation/useExamApi";
import { useUsersApi } from "@/modules/users/presentation/useUsersApi";
import Button from "@/shared-ui/component/Button";
import Card from "@/shared-ui/component/Card";
import { showWarningToast } from "@/shared-ui/component/Toast";
import ExamWorkspaceView from "../organisms/ExamWorkspaceView";

export interface ExamWorkspaceSectionProps {
  attemptId: string;
  examId?: string;
  examTitle?: string;
  studentName?: string;
  studentUsername?: string;
  durationSeconds?: number;
  timeStartSec?: number;
  extraTimeSeconds?: number;
  serverTimestampSec?: number;
  questions?: QuestionItemDTO[];
  maxStrikes?: number;
}

export const ExamWorkspaceSection: FC<ExamWorkspaceSectionProps> = ({
  attemptId,
  examId,
  examTitle: initialExamTitle,
  studentName: initialStudentName,
  studentUsername: initialStudentUsername,
  durationSeconds: initialDurationSeconds,
  timeStartSec: initialTimeStartSec,
  extraTimeSeconds = 0,
  serverTimestampSec: initialServerTimestampSec,
  questions: initialQuestions,
  maxStrikes = 3,
}) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { fetchExamSnapshot } = useExamApi();
  const { fetchCurrentUser } = useUsersApi();

  const queryExamId = searchParams.get("examId") || undefined;
  const [resolvedExamId, setResolvedExamId] = useState(
    examId || queryExamId || attemptId,
  );
  const [questions, setQuestions] = useState<QuestionItemDTO[] | null>(
    initialQuestions && initialQuestions.length > 0 ? initialQuestions : null,
  );
  const [examTitle, setExamTitle] = useState(initialExamTitle || "");
  const [durationSeconds, setDurationSeconds] = useState(
    initialDurationSeconds || 5400,
  );
  const [serverTimestampSec, setServerTimestampSec] = useState(
    initialServerTimestampSec || Math.floor(Date.now() / 1000),
  );
  const [timeStartSec, setTimeStartSec] = useState(
    initialTimeStartSec || Math.floor(Date.now() / 1000),
  );
  const [studentName, setStudentName] = useState(
    initialStudentName || "Peserta Ujian",
  );
  const [studentUsername, setStudentUsername] = useState<string | undefined>(
    initialStudentUsername,
  );
  const [isLoading, setIsLoading] = useState(
    !initialQuestions || initialQuestions.length === 0,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser()
      .then((user) => {
        if (!active || !user) return;
        if (user.fullName && !initialStudentName) {
          setStudentName(user.fullName);
        }
        if (user.username && !initialStudentUsername) {
          setStudentUsername(user.username);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [fetchCurrentUser, initialStudentName, initialStudentUsername]);

  useEffect(() => {
    if (initialQuestions && initialQuestions.length > 0) {
      setQuestions(initialQuestions);
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    const applySnapshot = (
      snapshot: ExamSnapshotDTO,
      targetExamId: string,
      persistedTimeStart?: number,
    ) => {
      if (snapshot.examId) {
        setResolvedExamId(String(snapshot.examId));
      }
      setQuestions(snapshot.questions);
      setExamTitle(
        snapshot.title || snapshot.courseName || `Ujian #${targetExamId}`,
      );
      if (snapshot.durationSeconds) {
        setDurationSeconds(snapshot.durationSeconds);
      }
      if (persistedTimeStart && !initialTimeStartSec) {
        setTimeStartSec(persistedTimeStart);
      }
      if (snapshot.serverTimestamp) {
        const normalizedServerSec =
          snapshot.serverTimestamp > 1_000_000_000_000
            ? Math.floor(snapshot.serverTimestamp / 1000)
            : snapshot.serverTimestamp;
        setServerTimestampSec(normalizedServerSec);
        if (!initialTimeStartSec && !persistedTimeStart) {
          setTimeStartSec(normalizedServerSec);
        }
      }
    };

    async function loadSnapshot() {
      setIsLoading(true);
      setErrorMessage(null);
      const targetExamId = examId || queryExamId || attemptId;
      try {
        const snapshot = await fetchExamSnapshot(targetExamId);
        if (!isMounted) return;

        if (snapshot?.questions && snapshot.questions.length > 0) {
          const existingMeta = await vault
            .getAttemptMeta(attemptId)
            .catch(() => undefined);
          applySnapshot(snapshot, targetExamId, existingMeta?.timeStart);

          // Persist snapshot & attempt metadata locally in IndexedDB for offline reload resilience
          void vault.saveExamSnapshot(targetExamId, snapshot).catch(() => {});
          if (snapshot.examId && String(snapshot.examId) !== targetExamId) {
            void vault
              .saveExamSnapshot(String(snapshot.examId), snapshot)
              .catch(() => {});
          }
          const normalizedServerSec = snapshot.serverTimestamp
            ? snapshot.serverTimestamp > 1_000_000_000_000
              ? Math.floor(snapshot.serverTimestamp / 1000)
              : snapshot.serverTimestamp
            : Math.floor(Date.now() / 1000);
          void vault
            .saveAttemptMeta({
              attemptId,
              examId: String(snapshot.examId || targetExamId),
              timeStart:
                initialTimeStartSec ||
                existingMeta?.timeStart ||
                normalizedServerSec,
              durationSeconds:
                snapshot.durationSeconds || initialDurationSeconds || 5400,
              extraTimeSeconds,
              maxStrikes: snapshot.maxStrikes || maxStrikes,
              strikeCount: existingMeta?.strikeCount ?? 0,
              status: existingMeta?.status ?? "IN_PROGRESS",
              syncVersion: existingMeta?.syncVersion ?? 0,
              lastServerTime: normalizedServerSec,
            })
            .catch(() => {});
        } else {
          setQuestions([]);
        }
      } catch (err) {
        if (!isMounted) return;

        // Offline-first fallback: rehydrate cached exam snapshot from local IndexedDB vault
        const cachedSnapshot = await vault
          .getExamSnapshot<ExamSnapshotDTO>(targetExamId)
          .catch(() => undefined);
        const cachedMeta = await vault
          .getAttemptMeta(attemptId)
          .catch(() => undefined);

        if (cachedSnapshot?.questions && cachedSnapshot.questions.length > 0) {
          applySnapshot(cachedSnapshot, targetExamId, cachedMeta?.timeStart);
          setServerTimestampSec(Math.floor(Date.now() / 1000));
          showWarningToast(
            "Mode offline aktif: naskah soal dimuat dari penyimpanan lokal perangkat.",
          );
          return;
        }

        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Gagal memuat naskah soal dari server CBT.",
        );
        setQuestions([]);
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    loadSnapshot();

    return () => {
      isMounted = false;
    };
  }, [
    attemptId,
    examId,
    queryExamId,
    initialQuestions,
    initialDurationSeconds,
    initialTimeStartSec,
    extraTimeSeconds,
    maxStrikes,
    fetchExamSnapshot,
  ]);

  if (isLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-100/90 p-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <RefreshCw className="h-8 w-8 animate-spin text-[#0097a7]" />
          <p className="text-xs font-semibold text-slate-600">
            Memuat naskah butir soal dari server CBT...
          </p>
        </div>
      </main>
    );
  }

  if (errorMessage || !questions || questions.length === 0) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-100/90 p-4">
        <Card variant="elevated" className="max-w-md p-6 text-center">
          <AlertCircle className="mx-auto mb-3 h-12 w-12 text-amber-500" />
          <h2 className="mb-2 text-base font-bold text-slate-800">
            Naskah Soal Belum Tersedia
          </h2>
          <p className="mb-6 text-xs text-slate-600">
            {errorMessage ||
              "Tidak ada butir soal yang ditemukan untuk sesi ujian ini. Silakan hubungi proktor atau pengawas ruang ujian."}
          </p>
          <Button
            type="button"
            variant="filled"
            color="primary"
            fullWidth
            onClick={() => router.replace("/student/lobby")}
          >
            Kembali ke Lobi Ujian
          </Button>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100/90 py-4 sm:py-6 px-4 md:px-6 select-none">
      <ExamWorkspaceView
        attemptId={attemptId}
        examId={resolvedExamId}
        examTitle={examTitle || "Asesmen CBT"}
        studentName={studentName}
        studentUsername={studentUsername}
        durationSeconds={durationSeconds}
        timeStartSec={timeStartSec}
        extraTimeSeconds={extraTimeSeconds}
        serverTimestampSec={serverTimestampSec}
        questions={questions}
        maxStrikes={maxStrikes}
      />
    </main>
  );
};

export default ExamWorkspaceSection;
