"use client";

import { type FC, useEffect, useMemo, useState } from "react";

export interface ExamWatermarkOverlayProps {
  studentName: string;
  studentUsername?: string;
  attemptId: string;
}

function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Dynamic anti-screenshot & anti-photo tiled diagonal watermark overlay.
 * Non-interactive (pointer-events-none, select-none) and unobtrusive while reading,
 * yet clearly reveals the student's identity if the exam screen is screenshotted or photographed.
 */
export const ExamWatermarkOverlay: FC<ExamWatermarkOverlayProps> = ({
  studentName,
  studentUsername,
  attemptId,
}) => {
  const [clockText, setClockText] = useState<string>(() =>
    formatClock(new Date()),
  );

  useEffect(() => {
    const id = setInterval(() => {
      setClockText(formatClock(new Date()));
    }, 60_000);
    return () => clearInterval(id);
  }, []);

  const stamp = useMemo(() => {
    const shortAttempt = attemptId.slice(0, 8).toUpperCase();
    const parts = [
      studentName.trim() || "Peserta CBT",
      studentUsername?.trim() || null,
      `#${shortAttempt}`,
      clockText,
    ].filter(Boolean);
    return parts.join(" • ");
  }, [studentName, studentUsername, attemptId, clockText]);

  const tiles = useMemo(() => Array.from({ length: 12 }, (_, idx) => idx), []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
      style={{
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        userSelect: "none",
      }}
    >
      <div className="grid h-full w-full grid-cols-2 sm:grid-cols-3 gap-y-16 gap-x-6 p-4 opacity-[0.07]">
        {tiles.map((tileIdx) => (
          <div
            key={tileIdx}
            className="flex items-center justify-center -rotate-24 text-center font-mono text-[11px] sm:text-xs font-bold tracking-wider text-slate-900 whitespace-nowrap"
          >
            {stamp}
          </div>
        ))}
      </div>
    </div>
  );
};

export default ExamWatermarkOverlay;
