import { prisma } from "@/libs/prisma";
import {
  formatStoredRoomAndSeat,
  parseStoredRoomAndSeat,
} from "@/libs/roomSeatUtils";
import { moodleSyncService } from "@/modules/sync/application/MoodleSyncService";
import type {
  ExamParticipantDTO,
  UpdateSeatNumberInputDTO,
} from "../../domain/dto/ExamRosterDTO";

export class ManageRosterUseCase {
  async getExamParticipants(examId: string): Promise<ExamParticipantDTO[]> {
    let attempts = await prisma.attempt.findMany({
      where: { examId },
      include: {
        user: true,
      },
      orderBy: { user: { username: "asc" } },
    });

    // On-demand backfill: if a Moodle-synced exam currently has 0 local participants,
    // pull fresh exam/course enrollments from Moodle once so course-enrolled students appear immediately.
    if (attempts.length === 0 && process.env.NODE_ENV !== "test") {
      try {
        const exam = await prisma.exam.findUnique({
          where: { id: examId },
          select: { moodleCbtId: true },
        });
        if (exam && exam.moodleCbtId > 0 && exam.moodleCbtId < 900_000) {
          await moodleSyncService.syncExamsFromMoodle();
          attempts = await prisma.attempt.findMany({
            where: { examId },
            include: {
              user: true,
            },
            orderBy: { user: { username: "asc" } },
          });
        }
      } catch {
        // Return local rows if Moodle is offline
      }
    }

    return attempts.map((att, index) => {
      const padded = index + 1 < 10 ? `0${index + 1}` : `${index + 1}`;
      const fallbackSeat = `M-${padded}`;
      const { roomCode, seatNumber } = parseStoredRoomAndSeat(
        att.user.roomCode,
        fallbackSeat,
      );
      const isUnboundPlaceholder =
        att.deviceHash === "unbound" && att.status === "IN_PROGRESS";

      return {
        attemptId: att.id,
        studentId: att.user.id,
        username: att.user.username,
        fullName: att.user.fullName,
        className: att.user.className,
        roomCode,
        seatNumber: seatNumber || fallbackSeat,
        status: isUnboundPlaceholder
          ? "NOT_STARTED"
          : (att.status as ExamParticipantDTO["status"]),
        score: att.finalScore,
        assignedAt: att.createdAt.toISOString(),
      };
    });
  }

  async updateSeatNumber(input: UpdateSeatNumberInputDTO): Promise<boolean> {
    const { studentId, roomCode, seatNumber } = input;
    try {
      await prisma.user.update({
        where: { id: studentId },
        data: { roomCode: formatStoredRoomAndSeat(roomCode, seatNumber) },
      });
      return true;
    } catch {
      return false;
    }
  }
}
