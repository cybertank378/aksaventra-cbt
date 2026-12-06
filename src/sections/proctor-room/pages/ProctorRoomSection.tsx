"use client";

import type { FC } from "react";
import type { UserRole } from "@/libs/enums";
import ProctorRoomView from "../organisms/ProctorRoomView";

export interface ProctorRoomSectionProps {
  examId: string;
  examTitle?: string;
  roomCode?: string;
  userRole?: UserRole;
}

export const ProctorRoomSection: FC<ProctorRoomSectionProps> = ({
  examId,
  examTitle,
  roomCode,
  userRole,
}) => {
  return (
    <div className="w-full space-y-4">
      {userRole === "PROCTOR" && !roomCode && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          Akun pengawas Anda belum ditugaskan ke ruang ujian mana pun. Hubungi
          Admin untuk menetapkan tepat 1 ruang pengawasan.
        </div>
      )}
      {userRole === "PROCTOR" && roomCode && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs font-semibold text-[#0d2b5c]">
          Mode Pengawas Ruang: Anda mengawasi khusus ruang{" "}
          <strong>{roomCode}</strong> (1 Proktor = 1 Ruang Ujian).
        </div>
      )}
      <ProctorRoomView
        examId={examId}
        examTitle={examTitle}
        roomCode={roomCode}
      />
    </div>
  );
};

export default ProctorRoomSection;
