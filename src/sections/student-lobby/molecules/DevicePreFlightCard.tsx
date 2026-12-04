"use client";

import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Globe,
  HardDrive,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Wifi,
  XCircle,
} from "lucide-react";
import { type FC, useCallback, useEffect, useState } from "react";
import { vault } from "@/libs/dexieVault";
import { scanDocumentForAiExtensions } from "@/security/aiUsageDetector";
import { checkCurrentBrowser } from "@/security/browserGuard";
import { isMobileOrTouchDevice } from "@/security/mobileExamGuard";
import { apiRequest } from "@/shared/api/apiRequest";
import Badge from "@/shared-ui/component/Badge";
import Button from "@/shared-ui/component/Button";
import Card from "@/shared-ui/component/Card";

export type CheckStatus =
  | "PENDING"
  | "CHECKING"
  | "SUCCESS"
  | "WARNING"
  | "ERROR";

export interface PreFlightItem {
  id: string;
  name: string;
  description: string;
  status: CheckStatus;
  detailMessage?: string;
  isCritical: boolean;
}

export interface DevicePreFlightCardProps {
  onReadyChange?: (isReady: boolean) => void;
  className?: string;
}

export const DevicePreFlightCard: FC<DevicePreFlightCardProps> = ({
  onReadyChange,
  className,
}) => {
  const [isRunning, setIsRunning] = useState(false);
  const [isMobileDevice, setIsMobileDevice] = useState(false);

  useEffect(() => {
    setIsMobileDevice(isMobileOrTouchDevice());
  }, []);
  const [checks, setChecks] = useState<Record<string, PreFlightItem>>({
    browser: {
      id: "browser",
      name: "Perangkat & Browser Ujian",
      description:
        "Android & Desktop wajib Google Chrome; Apple (iPhone/iPad/Mac) hanya Safari atau Chrome",
      status: "PENDING",
      isCritical: true,
    },
    aiGuard: {
      id: "aiGuard",
      name: "Deteksi Ekstensi AI & Automasi",
      description:
        "Memastikan tidak ada ekstensi asisten AI atau browser otomatis yang aktif",
      status: "PENDING",
      isCritical: true,
    },
    storage: {
      id: "storage",
      name: "Penyimpanan Offline (IndexedDB)",
      description: "Memastikan jawaban ujian tersimpan aman saat offline",
      status: "PENDING",
      isCritical: true,
    },
    network: {
      id: "network",
      name: "Koneksi Server CBT",
      description: "Memeriksa stabilitas jaringan dan latensi server",
      status: "PENDING",
      isCritical: true,
    },
    screen: {
      id: "screen",
      name: "Resolusi Layar Perangkat",
      description: "Ukuran viewport minimal yang disarankan (1024x600)",
      status: "PENDING",
      isCritical: false,
    },
  });

  const runAllChecks = useCallback(async () => {
    setIsRunning(true);

    // 0a. Device-Aware Browser Check (Android/Desktop: Chrome only; Apple: Safari or Chrome)
    const browserResult = checkCurrentBrowser();
    setChecks((prev) => ({
      ...prev,
      browser: {
        ...prev.browser,
        status: browserResult.allowed ? "SUCCESS" : "ERROR",
        detailMessage: browserResult.allowed
          ? `${browserResult.deviceLabel} · ${browserResult.browserName} terverifikasi`
          : browserResult.reason,
      },
    }));

    // 0b. AI Extension & Automation Check
    const aiFindings = scanDocumentForAiExtensions();
    setChecks((prev) => ({
      ...prev,
      aiGuard: {
        ...prev.aiGuard,
        status: aiFindings.length === 0 ? "SUCCESS" : "ERROR",
        detailMessage:
          aiFindings.length === 0
            ? "Bersih (tidak ada ekstensi AI atau automasi terdeteksi)"
            : `${aiFindings[0].summary}. Nonaktifkan ekstensi AI lalu klik Uji Ulang.`,
      },
    }));

    // 1. Storage Check (IndexedDB write & read test)
    setChecks((prev) => ({
      ...prev,
      storage: { ...prev.storage, status: "CHECKING" },
    }));

    let storageSuccess = false;
    let storageDetail = "";

    try {
      if (typeof window === "undefined" || !window.indexedDB) {
        throw new Error("IndexedDB tidak didukung oleh browser Anda");
      }
      const testAttemptId = "preflight_test";
      const testQuestionId = 999999;
      await vault.saveAnswer(testAttemptId, testQuestionId, "test_payload");
      const readRecord = await vault.getAllAnswers(testAttemptId);
      await vault.clearAttempt(testAttemptId);

      if (readRecord && readRecord.length > 0) {
        storageSuccess = true;
        storageDetail = "IndexedDB Aktif & Siap Simpan Offline";
      } else {
        throw new Error("Verifikasi pembacaan penyimpanan lokal gagal");
      }
    } catch (err) {
      storageSuccess = false;
      storageDetail =
        err instanceof Error
          ? err.message
          : "Penyimpanan browser diblokir (periksa mode Incognito)";
    }

    setChecks((prev) => ({
      ...prev,
      storage: {
        ...prev.storage,
        status: storageSuccess ? "SUCCESS" : "ERROR",
        detailMessage: storageDetail,
      },
    }));

    // 2. Network & Latency Check
    setChecks((prev) => ({
      ...prev,
      network: { ...prev.network, status: "CHECKING" },
    }));

    let networkStatus: CheckStatus = "CHECKING";
    let networkDetail = "";

    try {
      const startTime = performance.now();
      const res = await apiRequest<{ status: string }>("/api/health");
      const endTime = performance.now();
      const latencyMs = Math.round(endTime - startTime);

      if (res.success) {
        networkStatus = latencyMs > 1500 ? "WARNING" : "SUCCESS";
        networkDetail = `Terhubung (Latensi: ${latencyMs} ms)`;
      } else {
        networkStatus = "ERROR";
        networkDetail = "Respons server tidak valid";
      }
    } catch (_err) {
      networkStatus = "ERROR";
      networkDetail = "Koneksi ke server CBT terputus";
    }

    setChecks((prev) => ({
      ...prev,
      network: {
        ...prev.network,
        status: networkStatus,
        detailMessage: networkDetail,
      },
    }));

    // 3. Screen Check
    const screenWidth =
      typeof window !== "undefined" ? window.screen.width : 1280;
    const screenHeight =
      typeof window !== "undefined" ? window.screen.height : 720;
    const isAdequate = screenWidth >= 1024 && screenHeight >= 600;

    setChecks((prev) => ({
      ...prev,
      screen: {
        ...prev.screen,
        status: isAdequate ? "SUCCESS" : "WARNING",
        detailMessage: `${screenWidth} × ${screenHeight} px ${isAdequate ? "(Sesuai)" : "(Disarankan minimal 1024x600)"}`,
      },
    }));

    setIsRunning(false);
  }, []);

  useEffect(() => {
    runAllChecks();
  }, [runAllChecks]);

  // Evaluate readiness whenever checks change
  useEffect(() => {
    const list = Object.values(checks);
    const hasPendingOrChecking = list.some(
      (c) => c.status === "PENDING" || c.status === "CHECKING",
    );
    const hasCriticalError = list.some(
      (c) => c.isCritical && c.status === "ERROR",
    );

    const isReady = !hasPendingOrChecking && !hasCriticalError;
    onReadyChange?.(isReady);
  }, [checks, onReadyChange]);

  const allItems = Object.values(checks);
  const isAllReady = allItems.every((item) =>
    item.isCritical
      ? item.status === "SUCCESS" || item.status === "WARNING"
      : true,
  );

  const getStatusIcon = (status: CheckStatus) => {
    switch (status) {
      case "CHECKING":
        return (
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-[#0097a7]" />
        );
      case "SUCCESS":
        return <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />;
      case "WARNING":
        return <AlertTriangle size={18} className="text-amber-500 shrink-0" />;
      case "ERROR":
        return <XCircle size={18} className="text-rose-600 shrink-0" />;
      default:
        return <div className="h-4 w-4 rounded-full bg-slate-300" />;
    }
  };

  const getCheckIcon = (id: string) => {
    switch (id) {
      case "browser":
        return <Globe size={18} className="text-[#0d2b5c]" />;
      case "aiGuard":
        return <Bot size={18} className="text-rose-600" />;
      case "storage":
        return <HardDrive size={18} className="text-[#0d2b5c]" />;
      case "network":
        return <Wifi size={18} className="text-[#0097a7]" />;
      case "screen":
        return <Monitor size={18} className="text-slate-600" />;
      default:
        return null;
    }
  };

  return (
    <Card
      variant="default"
      title="Pemeriksaan Kesiapan Perangkat (Pre-Flight Check)"
      subtitle="Sistem secara otomatis menguji kesiapan browser, memori, dan koneksi"
      headerRight={
        <Button
          variant="outline"
          color="secondary"
          size="sm"
          onClick={runAllChecks}
          loading={isRunning}
          leftIcon={RefreshCw}
        >
          Uji Ulang
        </Button>
      }
      className={className}
    >
      <div className="flex flex-col gap-3 p-4 sm:p-6">
        {/* Readiness Summary Banner */}
        <div
          className={`flex items-center justify-between rounded-xl border p-4 ${
            isAllReady
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
              : "border-rose-200 bg-rose-50/70 text-rose-900"
          }`}
        >
          <div className="flex items-center gap-3">
            {isAllReady ? (
              <ShieldCheck size={24} className="text-emerald-600" />
            ) : (
              <ShieldAlert size={24} className="text-rose-600" />
            )}
            <div>
              <p className="text-sm font-bold">
                {isAllReady
                  ? "Semua Sistem Siap untuk Ujian"
                  : "Perangkat Belum Memenuhi Syarat Ujian"}
              </p>
              <p className="text-xs opacity-80">
                {isAllReady
                  ? "Perangkat, browser resmi (Android: Chrome / Apple: Safari atau Chrome), deteksi anti-AI, penyimpanan offline, dan koneksi server telah terverifikasi."
                  : "Terdapat pemeriksaan kritis yang gagal (Android wajib Google Chrome; Apple wajib Safari/Chrome; tanpa ekstensi AI). Perbaiki sebelum memasukkan token."}
              </p>
            </div>
          </div>
          <Badge
            color={isAllReady ? "success" : "error"}
            variant="filled"
            size="sm"
          >
            {isAllReady ? "STATUS: SIAP" : "STATUS: BELUM SIAP"}
          </Badge>
        </div>

        {/* Checklist Rows */}
        <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
          {allItems.map((check) => (
            <div
              key={check.id}
              className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 transition-colors hover:bg-white"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white border border-slate-200 shadow-2xs">
                  {getCheckIcon(check.id)}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-slate-800">
                    {check.name}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {check.detailMessage || check.description}
                  </p>
                </div>
              </div>
              <div className="shrink-0 pl-2">{getStatusIcon(check.status)}</div>
            </div>
          ))}
        </div>

        {/* Mobile Device Anti-Cheat Guidelines */}
        {isMobileDevice && (
          <div className="mt-1 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-amber-950">
            <Smartphone className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="font-bold">
                Aturan Ujian pada Perangkat Handphone / Tablet
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-900/90">
                <li>
                  Aktifkan mode <strong>Jangan Ganggu (Do Not Disturb)</strong>{" "}
                  agar notifikasi tidak mengganggu fokus ujian.
                </li>
                <li>
                  Dilarang menggunakan{" "}
                  <strong>layar belah (split-screen)</strong>,{" "}
                  <strong>jendela mengambang (floating window)</strong>,{" "}
                  <strong>Circle to Search</strong>, atau berpindah aplikasi
                  (intip cepat berulang akan mengunci ujian secara otomatis).
                </li>
                <li>
                  Layar soal dilindungi watermark identitas dinamis dan alarm
                  peringatan pelanggaran otomatis.
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
};

export default DevicePreFlightCard;
