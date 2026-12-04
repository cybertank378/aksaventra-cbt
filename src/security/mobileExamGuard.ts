/**
 * Aksaventra CBT Mobile Anti-Cheating Guard
 *
 * Hardens smartphone/tablet exams (Android Chrome & iOS Chrome/CriOS) against:
 * 1. Quick-peek app switching / Android Circle to Search / Gemini overlay / floating windows.
 * 2. Chrome Android "Touch to Search" & iOS long-press callout ("Look Up" / "Search with Lens").
 * 3. iOS Fullscreen API non-support detection (avoids locking iPhone Chrome users behind an impossible gate).
 * 4. Audible Web Audio alert beep on integrity violations so room proctors are alerted immediately.
 */

import { shouldIgnoreExamShortcut } from "./quizFocusGuard";

export interface QuickPeekTrackerOptions {
  /** Number of blur/hide exits inside `windowMs` before triggering an immediate strike. */
  maxQuickPeeksBeforeStrike?: number;
  /** Rolling time window in milliseconds (default 2 minutes). */
  windowMs?: number;
}

export interface QuickPeekDecision {
  isRepeatedQuickPeek: boolean;
  recentExitCount: number;
  summary: string;
}

/**
 * Tracks repeated short exits (e.g., < 3s app switch, Circle to Search, floating window tap)
 * so students cannot abuse grace timers by repeatedly peeking and returning quickly.
 */
export function createQuickPeekTracker(options: QuickPeekTrackerOptions = {}) {
  const maxQuickPeeks = options.maxQuickPeeksBeforeStrike ?? 2;
  const windowMs = options.windowMs ?? 120_000;
  const exitTimestamps: number[] = [];

  return {
    recordExit(now: number = Date.now()): QuickPeekDecision {
      const cutoff = now - windowMs;
      while (exitTimestamps.length > 0 && exitTimestamps[0] < cutoff) {
        exitTimestamps.shift();
      }
      exitTimestamps.push(now);

      const recentExitCount = exitTimestamps.length;
      const isRepeatedQuickPeek = recentExitCount >= maxQuickPeeks;

      return {
        isRepeatedQuickPeek,
        recentExitCount,
        summary: isRepeatedQuickPeek
          ? `Indikasi intip cepat berulang (berpindah aplikasi / overlay AI ${recentExitCount}x dalam ${Math.round(windowMs / 1000)} detik)`
          : "Berpindah aplikasi / keluar dari fokus layar ujian",
      };
    },
    reset() {
      exitTimestamps.length = 0;
    },
  };
}

/**
 * Detects whether the current browser runs on iOS (iPhone / iPod / iPad),
 * where Apple WebKit restricts standard Element.requestFullscreen() on web pages.
 */
export function isIOSDevice(
  userAgent: string = typeof navigator !== "undefined"
    ? navigator.userAgent
    : "",
  maxTouchPoints: number = typeof navigator !== "undefined"
    ? navigator.maxTouchPoints || 0
    : 0,
): boolean {
  if (/iPhone|iPod|iPad/i.test(userAgent)) {
    return true;
  }
  // iPadOS 13+ reports Macintosh UA with multi-touch support
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) {
    return true;
  }
  return false;
}

/**
 * Checks whether the current browser actually supports Fullscreen API on documentElement.
 * Returns false on iPhone iOS Chrome (CriOS) so students are not permanently locked out.
 */
export function supportsExamFullscreen(
  doc: Document | undefined = typeof document !== "undefined"
    ? document
    : undefined,
  nav: Navigator | undefined = typeof navigator !== "undefined"
    ? navigator
    : undefined,
): boolean {
  if (!doc) return false;
  if (nav && isIOSDevice(nav.userAgent || "", nav.maxTouchPoints || 0)) {
    return false;
  }

  const root = doc.documentElement as unknown as {
    requestFullscreen?: unknown;
    webkitRequestFullscreen?: unknown;
    mozRequestFullScreen?: unknown;
    msRequestFullscreen?: unknown;
  };
  const docFlags = doc as unknown as {
    fullscreenEnabled?: boolean;
    webkitFullscreenEnabled?: boolean;
  };

  if (
    docFlags.fullscreenEnabled === false ||
    docFlags.webkitFullscreenEnabled === false
  ) {
    return false;
  }

  return Boolean(
    root &&
      (typeof root.requestFullscreen === "function" ||
        typeof root.webkitRequestFullscreen === "function" ||
        typeof root.mozRequestFullScreen === "function" ||
        typeof root.msRequestFullscreen === "function"),
  );
}

/**
 * Detects whether the student is using a mobile or touch-first device (smartphone / tablet).
 */
export function isMobileOrTouchDevice(
  userAgent: string = typeof navigator !== "undefined"
    ? navigator.userAgent
    : "",
  screenWidth: number = typeof window !== "undefined"
    ? window.screen?.availWidth || window.innerWidth || 0
    : 0,
  maxTouchPoints: number = typeof navigator !== "undefined"
    ? navigator.maxTouchPoints || 0
    : 0,
): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) {
    return true;
  }
  return maxTouchPoints > 0 && screenWidth > 0 && screenWidth < 1024;
}

/**
 * Attaches listeners to block text selection and Chrome Android "Touch to Search" /
 * iOS long-press callouts on question text and images, while keeping essay inputs usable.
 */
export function attachMobileAntiTouchSearchGuard(
  doc: Document | undefined = typeof document !== "undefined"
    ? document
    : undefined,
): () => void {
  if (!doc) return () => {};

  const handleSelectStart = (e: Event) => {
    if (shouldIgnoreExamShortcut(e.target)) {
      return;
    }
    e.preventDefault();
  };

  const handleSelectionChange = () => {
    const active = doc.activeElement;
    if (shouldIgnoreExamShortcut(active)) {
      return;
    }
    const sel = doc.getSelection?.();
    if (sel && sel.toString().trim().length > 0) {
      try {
        sel.removeAllRanges();
      } catch {
        // Ignore selection clearing errors on restricted browsers
      }
    }
  };

  doc.addEventListener("selectstart", handleSelectStart, true);
  doc.addEventListener("selectionchange", handleSelectionChange);

  return () => {
    doc.removeEventListener("selectstart", handleSelectStart, true);
    doc.removeEventListener("selectionchange", handleSelectionChange);
  };
}

let lastAlertToneAt = 0;

/**
 * Emits a brief audible two-tone alert via Web Audio API when a security violation occurs,
 * alerting nearby room proctors. Fails silently if AudioContext is unavailable or blocked.
 */
export function playViolationAlertTone(minIntervalMs = 3000): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  const now = Date.now();
  if (now - lastAlertToneAt < minIntervalMs) {
    return false;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;

  if (!AudioCtx) {
    return false;
  }

  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.14);

    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.28, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.34);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };

    lastAlertToneAt = now;
    return true;
  } catch {
    return false;
  }
}

/**
 * Resets internal audio throttle timestamp (useful for deterministic unit tests).
 */
export function resetViolationAlertThrottle(): void {
  lastAlertToneAt = 0;
}
