// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeClipboardHtmlForAiSource,
  analyzeTextForAiSignals,
  attachAiUsageDetectors,
  checkWindowSidePanelOrSplitScreen,
  isAiAssistantShortcut,
  scanDocumentForAiExtensions,
} from "@/security/aiUsageDetector";
import {
  checkServerRequestBrowser,
  detectBrowserFromSignals,
  detectDevicePlatform,
} from "@/security/browserGuard";
import {
  attachMobileAntiTouchSearchGuard,
  createQuickPeekTracker,
  isIOSDevice,
  isMobileOrTouchDevice,
  playViolationAlertTone,
  resetViolationAlertThrottle,
  supportsExamFullscreen,
} from "@/security/mobileExamGuard";

describe("Device-Aware Browser Guard (browserGuard)", () => {
  it("detects device platforms accurately (Android, Apple iOS/iPadOS, Apple macOS, Windows)", () => {
    expect(
      detectDevicePlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
      }).platform,
    ).toBe("ANDROID");

    expect(
      detectDevicePlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Version/17.6 Mobile/15E148 Safari/604.1",
      }).platform,
    ).toBe("APPLE_IOS");

    // iPadOS desktop-mode UA with touch points
    const ipadDesktopMode = detectDevicePlatform({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15",
      maxTouchPoints: 5,
    });
    expect(ipadDesktopMode.platform).toBe("APPLE_IOS");
    expect(ipadDesktopMode.label).toContain("iPad");

    expect(
      detectDevicePlatform({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15",
        maxTouchPoints: 0,
      }).platform,
    ).toBe("APPLE_MACOS");

    expect(
      detectDevicePlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      }).platform,
    ).toBe("WINDOWS");
  });

  it("allows ONLY Google Chrome on Android & Windows, and ONLY Safari or Google Chrome on Apple devices", () => {
    const desktopChrome = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      brands: [
        { brand: "Google Chrome", version: "131" },
        { brand: "Chromium", version: "131" },
      ],
    });
    expect(desktopChrome.allowed).toBe(true);
    expect(desktopChrome.devicePlatform).toBe("WINDOWS");
    expect(desktopChrome.browserName).toBe("Google Chrome");

    const androidChrome = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.104 Mobile Safari/537.36",
      brands: [
        { brand: "Google Chrome", version: "131" },
        { brand: "Chromium", version: "131" },
      ],
    });
    expect(androidChrome.allowed).toBe(true);
    expect(androidChrome.devicePlatform).toBe("ANDROID");
    expect(androidChrome.browserName).toBe("Google Chrome (Android)");

    const iosChrome = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    });
    expect(iosChrome.allowed).toBe(true);
    expect(iosChrome.devicePlatform).toBe("APPLE_IOS");
    expect(iosChrome.browserName).toBe("Google Chrome (iOS)");

    const iosSafari = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
    });
    expect(iosSafari.allowed).toBe(true);
    expect(iosSafari.devicePlatform).toBe("APPLE_IOS");
    expect(iosSafari.browserName).toBe("Apple Safari (iOS)");

    const macSafari = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
    });
    expect(macSafari.allowed).toBe(true);
    expect(macSafari.devicePlatform).toBe("APPLE_MACOS");
    expect(macSafari.browserName).toBe("Apple Safari (macOS)");

    const macChrome = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      brands: [
        { brand: "Google Chrome", version: "131" },
        { brand: "Chromium", version: "131" },
      ],
    });
    expect(macChrome.allowed).toBe(true);
    expect(macChrome.devicePlatform).toBe("APPLE_MACOS");
    expect(macChrome.browserName).toBe("Google Chrome (macOS)");
  });

  it("blocks built-in Android OEM browsers, Android WebViews, and iOS in-app WKWebViews", () => {
    const builtInUas = [
      "Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; U; Android 13; id-id; Redmi Note 12) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.118 Mobile Safari/537.36 XiaoMi/MiuiBrowser/14.1.2",
      "Mozilla/5.0 (Linux; Android 13; CPH2477) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36 HeyTapBrowser/45.10.1.1",
      "Mozilla/5.0 (Linux; Android 13; V2204) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Mobile Safari/537.36 VivoBrowser/13.2.10.0",
      "Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-NX9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.1.302 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 312.0.0.0",
      // iOS embedded WKWebView (missing Version/ & Safari/ tokens)
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
      // iOS in-app Google App / Instagram WebView
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/340.0.0 Mobile/15E148 Safari/604.1",
    ];

    for (const ua of builtInUas) {
      const res = detectBrowserFromSignals({ userAgent: ua });
      expect(res.allowed).toBe(false);
      expect(res.isBuiltInOrWebView).toBe(true);
    }
  });

  it("blocks alternative browsers on Android, Apple iOS/macOS, and Windows (Edge, Firefox, Opera, Brave, AI browsers, WebDriver)", () => {
    // Non-Chrome on Android (Firefox, Edge, Opera)
    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0",
      }).allowed,
    ).toBe(false);

    // Non-Safari/Chrome on Apple iOS (Firefox iOS, Edge iOS, Opera iOS)
    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15",
      }).allowed,
    ).toBe(false);
    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/131.0 Mobile/15E148 Safari/605.1.15",
      }).allowed,
    ).toBe(false);

    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      }).allowed,
    ).toBe(false);

    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
      }).allowed,
    ).toBe(false);

    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/114.0.0.0",
      }).allowed,
    ).toBe(false);

    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        isBrave: true,
      }).allowed,
    ).toBe(false);

    expect(
      detectBrowserFromSignals({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        brands: [{ brand: "Perplexity Comet", version: "131" }],
      }).allowed,
    ).toBe(false);

    const atlasBrowser = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      brands: [{ brand: "ChatGPT Atlas", version: "1" }],
    });
    expect(atlasBrowser.allowed).toBe(false);
    expect(atlasBrowser.browserName).toContain("ChatGPT Atlas");

    const automation = detectBrowserFromSignals({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      webdriver: true,
    });
    expect(automation.allowed).toBe(false);
    expect(automation.isAutomation).toBe(true);
  });

  it("validates HTTP headers server-side via checkServerRequestBrowser (Chrome on Android/Desktop, Safari/Chrome on Apple)", () => {
    const edgeHeaders = new Headers({
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "sec-ch-ua": '"Microsoft Edge";v="131", "Chromium";v="131"',
      "sec-ch-ua-platform": '"Windows"',
    });
    expect(checkServerRequestBrowser(edgeHeaders).allowed).toBe(false);

    const androidSamsungHeaders = new Headers({
      "user-agent":
        "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36 SamsungBrowser/25.0",
      "sec-ch-ua-platform": '"Android"',
    });
    const samsungRes = checkServerRequestBrowser(androidSamsungHeaders);
    expect(samsungRes.allowed).toBe(false);
    expect(samsungRes.devicePlatform).toBe("ANDROID");

    const iosSafariHeaders = new Headers({
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
    });
    const iosSafariRes = checkServerRequestBrowser(iosSafariHeaders);
    expect(iosSafariRes.allowed).toBe(true);
    expect(iosSafariRes.devicePlatform).toBe("APPLE_IOS");
    expect(iosSafariRes.browserName).toBe("Apple Safari (iOS)");

    const chromeHeaders = new Headers({
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131"',
      "sec-ch-ua-platform": '"Windows"',
    });
    expect(checkServerRequestBrowser(chromeHeaders).allowed).toBe(true);
  });
});

describe("AI Usage Detector (aiUsageDetector)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    const winRec = window as unknown as Record<string, unknown>;
    delete winRec.__MONICA__;
    delete winRec.__CHATGPT__;
    delete winRec.__GEMINI__;
  });

  it("detects ChatGPT, Google Gemini, and other AI extension DOM elements, iframes, and globals", () => {
    const monicaDiv = document.createElement("div");
    monicaDiv.id = "monica-content-root";
    document.body.appendChild(monicaDiv);

    const chatgptOverlay = document.createElement("div");
    chatgptOverlay.id = "chatgpt-assistant-panel";
    document.body.appendChild(chatgptOverlay);

    const geminiOverlay = document.createElement("div");
    geminiOverlay.setAttribute("data-gemini-id", "ask-gemini-panel");
    document.body.appendChild(geminiOverlay);

    const chatgptFrame = document.createElement("iframe");
    chatgptFrame.setAttribute("src", "https://chatgpt.com/c/example");
    document.body.appendChild(chatgptFrame);

    const geminiFrame = document.createElement("iframe");
    geminiFrame.setAttribute("src", "https://gemini.google.com/app");
    document.body.appendChild(geminiFrame);

    const extFrame = document.createElement("iframe");
    extFrame.setAttribute(
      "src",
      "chrome-extension://abcdef123456/sidebar.html",
    );
    document.body.appendChild(extFrame);

    const findings = scanDocumentForAiExtensions(document, window);
    expect(findings.some((f) => f.summary.includes("Monica AI"))).toBe(true);
    expect(findings.some((f) => f.summary.includes("ChatGPT / OpenAI"))).toBe(
      true,
    );
    expect(findings.some((f) => f.summary.includes("Google Gemini"))).toBe(
      true,
    );
    expect(findings.some((f) => f.signalType === "AI_EXTENSION_DOM")).toBe(
      true,
    );
  });

  it("detects known AI window runtime globals including ChatGPT and Gemini", () => {
    const winRec = window as unknown as Record<string, unknown>;
    winRec.__MONICA__ = { active: true };
    winRec.__CHATGPT__ = { injected: true };
    winRec.__GEMINI__ = { injected: true };

    const findings = scanDocumentForAiExtensions(document, window);
    expect(
      findings.some(
        (f) =>
          f.signalType === "AI_GLOBAL_RUNTIME" &&
          f.summary.includes("Monica AI"),
      ),
    ).toBe(true);
    expect(
      findings.some(
        (f) =>
          f.signalType === "AI_GLOBAL_RUNTIME" &&
          f.summary.includes("ChatGPT / OpenAI"),
      ),
    ).toBe(true);
    expect(
      findings.some(
        (f) =>
          f.signalType === "AI_GLOBAL_RUNTIME" &&
          f.summary.includes("Google Gemini"),
      ),
    ).toBe(true);
  });

  it("detects direct navigation from ChatGPT or Google Gemini via document.referrer", () => {
    const fakeDocFromChatGpt = {
      referrer: "https://chatgpt.com/",
      querySelectorAll: () => [],
      documentElement: { children: [] },
      body: { children: [] },
    } as unknown as Document;

    const chatGptFindings = scanDocumentForAiExtensions(
      fakeDocFromChatGpt,
      undefined,
    );
    expect(
      chatGptFindings.some(
        (f) =>
          f.signalType === "AI_REFERRER" &&
          f.summary.includes("ChatGPT / OpenAI"),
      ),
    ).toBe(true);

    const fakeDocFromGemini = {
      referrer: "https://gemini.google.com/app",
      querySelectorAll: () => [],
      documentElement: { children: [] },
      body: { children: [] },
    } as unknown as Document;

    const geminiFindings = scanDocumentForAiExtensions(
      fakeDocFromGemini,
      undefined,
    );
    expect(
      geminiFindings.some(
        (f) =>
          f.signalType === "AI_REFERRER" && f.summary.includes("Google Gemini"),
      ),
    ).toBe(true);
  });

  it("detects clipboard HTML fingerprints copied from ChatGPT, Google Gemini, Claude, and DeepSeek", () => {
    const chatGptHtml =
      '<div class="markdown prose"><p data-start="0" data-end="68">Hukum Newton pertama menjelaskan tentang kelembaman benda.</p></div>';
    const chatGptRes = analyzeClipboardHtmlForAiSource(chatGptHtml);
    expect(chatGptRes?.signalType).toBe("AI_CLIPBOARD_SOURCE");
    expect(chatGptRes?.summary).toContain("ChatGPT / OpenAI");

    const geminiHtml =
      '<message-content class="model-response-text"><p data-path-to-node="0">Fotosintesis menghasilkan oksigen dan glukosa.</p></message-content>';
    const geminiRes = analyzeClipboardHtmlForAiSource(geminiHtml);
    expect(geminiRes?.signalType).toBe("AI_CLIPBOARD_SOURCE");
    expect(geminiRes?.summary).toContain("Google Gemini");

    const claudeHtml =
      '<div class="font-claude-response"><p>Penjelasan singkat mengenai sel eukariotik.</p></div>';
    expect(analyzeClipboardHtmlForAiSource(claudeHtml)?.summary).toContain(
      "Claude AI",
    );

    const deepseekHtml =
      '<div class="ds-markdown"><p>Hasil perhitungan adalah 42.</p></div>';
    expect(analyzeClipboardHtmlForAiSource(deepseekHtml)?.summary).toContain(
      "DeepSeek AI",
    );

    const normalHtml = "<p>Jawaban siswa biasa dari catatan.</p>";
    expect(analyzeClipboardHtmlForAiSource(normalHtml)).toBeNull();
  });

  it("detects AI sidebar & launcher keyboard shortcuts including Gemini/ChatGPT Alt+G", () => {
    expect(
      isAiAssistantShortcut(
        new KeyboardEvent("keydown", { key: "m", ctrlKey: true }),
      ).blocked,
    ).toBe(true);
    expect(
      isAiAssistantShortcut(
        new KeyboardEvent("keydown", { key: "j", altKey: true }),
      ).blocked,
    ).toBe(true);
    expect(
      isAiAssistantShortcut(
        new KeyboardEvent("keydown", { key: "g", altKey: true }),
      ).blocked,
    ).toBe(true);
    expect(
      isAiAssistantShortcut(
        new KeyboardEvent("keydown", { code: "Space", altKey: true }),
      ).blocked,
    ).toBe(true);
    expect(
      isAiAssistantShortcut(new KeyboardEvent("keydown", { key: "a" })).blocked,
    ).toBe(false);
  });

  it("detects burst text injection, zero-width AI watermarks, AI URLs, and ChatGPT/Gemini boilerplate phrases", () => {
    const burst = analyzeTextForAiSignals("A".repeat(80), 80, 100);
    expect(burst?.signalType).toBe("AI_PASTE_OR_INJECTION");

    const watermark = analyzeTextForAiSignals(
      "Fotosintesis adalah proses\u200B pembentukan glukosa oleh tumbuhan.",
      1,
      500,
    );
    expect(watermark?.signalType).toBe("AI_TEXT_SIGNATURE");

    const boilerplate = analyzeTextForAiSignals(
      "Tentu, berikut adalah jawaban lengkap mengenai hukum Newton.",
      1,
      500,
    );
    expect(boilerplate?.signalType).toBe("AI_TEXT_SIGNATURE");

    const geminiIntro = analyzeTextForAiSignals(
      "Halo! Saya Gemini, model bahasa besar yang dikembangkan oleh Google.",
      1,
      500,
    );
    expect(geminiIntro?.signalType).toBe("AI_TEXT_SIGNATURE");
    expect(geminiIntro?.summary).toContain("Google Gemini");

    const chatGptUrl = analyzeTextForAiSignals(
      "Sumber: https://chatgpt.com/share/abc123",
      1,
      500,
    );
    expect(chatGptUrl?.signalType).toBe("AI_TEXT_SIGNATURE");
    expect(chatGptUrl?.summary).toContain("ChatGPT / OpenAI");

    // Normal human typing (even mentioning words like 'gemini' in astronomy) must NOT trigger false alarms
    const normalTyping = analyzeTextForAiSignals(
      "Fotosintesis terjadi pada kloroplas daun dengan bantuan cahaya matahari. Rasi bintang Gemini terlihat di langit utara.",
      1,
      250,
    );
    expect(normalTyping).toBeNull();
  });

  it("detects Chrome side-panel / split-screen layouts on desktop and mobile Android split-screen / floating windows", () => {
    const fakeWin = {
      screen: { availWidth: 1440, availHeight: 900 },
      outerWidth: 1440,
      outerHeight: 900,
      innerWidth: 1040, // 400px AI sidebar / side-panel open
    } as unknown as Window;

    const sidePanel = checkWindowSidePanelOrSplitScreen(fakeWin);
    expect(sidePanel?.signalType).toBe("AI_SIDEBAR_OR_SPLIT_SCREEN");

    const cleanDesktopWin = {
      screen: { availWidth: 1440, availHeight: 900 },
      outerWidth: 1440,
      outerHeight: 900,
      innerWidth: 1424,
    } as unknown as Window;
    expect(checkWindowSidePanelOrSplitScreen(cleanDesktopWin)).toBeNull();

    // Mobile Android split-screen (portrait 390x844 shrunk to 390x420)
    const mobileSplitWin = {
      screen: { availWidth: 390, availHeight: 844 },
      outerWidth: 390,
      outerHeight: 420,
      innerWidth: 390,
      document,
    } as unknown as Window;
    const mobileSplit = checkWindowSidePanelOrSplitScreen(mobileSplitWin);
    expect(mobileSplit?.signalType).toBe("AI_SIDEBAR_OR_SPLIT_SCREEN");
    expect(mobileSplit?.summary).toContain("layar belah");

    // Mobile Android floating window / pop-up view
    const mobileFloatingWin = {
      screen: { availWidth: 390, availHeight: 844 },
      outerWidth: 290,
      outerHeight: 520,
      innerWidth: 290,
      document,
    } as unknown as Window;
    const mobileFloating = checkWindowSidePanelOrSplitScreen(mobileFloatingWin);
    expect(mobileFloating?.signalType).toBe("AI_SIDEBAR_OR_SPLIT_SCREEN");
    expect(mobileFloating?.summary).toContain("Jendela mengambang");

    // Normal full-screen mobile Chrome (with address/status bar) must NOT false alarm
    const cleanMobileWin = {
      screen: { availWidth: 390, availHeight: 844 },
      outerWidth: 390,
      outerHeight: 770,
      innerWidth: 390,
      document,
    } as unknown as Window;
    expect(checkWindowSidePanelOrSplitScreen(cleanMobileWin)).toBeNull();
  });

  it("intercepts AI shortcuts via attachAiUsageDetectors", () => {
    const onDetect = vi.fn();
    const unbind = attachAiUsageDetectors({
      onDetect,
      enableSidePanelCheck: false,
      scanIntervalMs: 60_000,
    });

    const shortcutEvt = new KeyboardEvent("keydown", {
      key: "m",
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(shortcutEvt);

    expect(shortcutEvt.defaultPrevented).toBe(true);
    expect(onDetect).toHaveBeenCalledWith(
      expect.objectContaining({ signalType: "AI_SHORTCUT" }),
    );

    const pasteEvt = new Event("paste", { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvt, "clipboardData", {
      value: {
        getData: (type: string) =>
          type === "text/html"
            ? '<p data-start="0" data-end="25">Jawaban dari ChatGPT</p>'
            : "Jawaban dari ChatGPT",
      },
    });
    document.dispatchEvent(pasteEvt);

    expect(pasteEvt.defaultPrevented).toBe(true);
    expect(onDetect).toHaveBeenCalledWith(
      expect.objectContaining({
        signalType: "AI_CLIPBOARD_SOURCE",
        summary: expect.stringContaining("ChatGPT / OpenAI"),
      }),
    );

    unbind();
  });
});

describe("Mobile Anti-Cheat Guard (mobileExamGuard)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetViolationAlertThrottle();
  });

  it("escalates repeated quick-peek exits within the rolling time window", () => {
    const tracker = createQuickPeekTracker({
      maxQuickPeeksBeforeStrike: 2,
      windowMs: 60_000,
    });

    const first = tracker.recordExit(10_000);
    expect(first.isRepeatedQuickPeek).toBe(false);
    expect(first.recentExitCount).toBe(1);

    const second = tracker.recordExit(25_000);
    expect(second.isRepeatedQuickPeek).toBe(true);
    expect(second.recentExitCount).toBe(2);
    expect(second.summary).toContain("intip cepat berulang");

    // After rolling window expires, old timestamps are pruned
    const later = tracker.recordExit(100_000);
    expect(later.isRepeatedQuickPeek).toBe(false);
    expect(later.recentExitCount).toBe(1);
  });

  it("detects iOS devices and disables mandatory Web Fullscreen gate on iPhone Chrome (CriOS)", () => {
    const iphoneUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1";
    const androidUa =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.104 Mobile Safari/537.36";

    expect(isIOSDevice(iphoneUa, 5)).toBe(true);
    expect(isIOSDevice(androidUa, 5)).toBe(false);
    expect(isMobileOrTouchDevice(androidUa, 390, 5)).toBe(true);
    expect(
      isMobileOrTouchDevice("Mozilla/5.0 (Windows NT 10.0)", 1440, 0),
    ).toBe(false);

    const fakeDoc = {
      documentElement: { requestFullscreen: vi.fn() },
      fullscreenEnabled: true,
    } as unknown as Document;

    expect(
      supportsExamFullscreen(fakeDoc, {
        userAgent: iphoneUa,
        maxTouchPoints: 5,
      } as Navigator),
    ).toBe(false);
    expect(
      supportsExamFullscreen(fakeDoc, {
        userAgent: androidUa,
        maxTouchPoints: 5,
      } as Navigator),
    ).toBe(true);
  });

  it("blocks Touch-to-Search text selection on question stem while allowing essay textarea", () => {
    const unbind = attachMobileAntiTouchSearchGuard(document);

    const stemDiv = document.createElement("div");
    stemDiv.textContent = "Soal pilihan ganda";
    document.body.appendChild(stemDiv);

    const essayArea = document.createElement("textarea");
    document.body.appendChild(essayArea);

    const stemSelect = new Event("selectstart", {
      bubbles: true,
      cancelable: true,
    });
    stemDiv.dispatchEvent(stemSelect);
    expect(stemSelect.defaultPrevented).toBe(true);

    const essaySelect = new Event("selectstart", {
      bubbles: true,
      cancelable: true,
    });
    essayArea.dispatchEvent(essaySelect);
    expect(essaySelect.defaultPrevented).toBe(false);

    unbind();
  });

  it("emits throttled Web Audio alert tone safely when AudioContext is available", () => {
    const oscMock = {
      type: "sine",
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null as null | (() => void),
    };
    const gainMock = {
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    };
    const closeMock = vi.fn().mockResolvedValue(undefined);
    class FakeAudioContext {
      currentTime = 0;
      destination = {};
      createOscillator = () => oscMock;
      createGain = () => gainMock;
      close = closeMock;
    }

    const origAudio = window.AudioContext;
    (window as unknown as { AudioContext: unknown }).AudioContext =
      FakeAudioContext;
    try {
      expect(playViolationAlertTone(3000)).toBe(true);
      expect(oscMock.start).toHaveBeenCalledTimes(1);
      // Throttled within 3000ms
      expect(playViolationAlertTone(3000)).toBe(false);
    } finally {
      (window as unknown as { AudioContext: unknown }).AudioContext = origAudio;
    }
  });
});
