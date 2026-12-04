/**
 * Aksaventra CBT Device-Aware Browser Enforcement Guard
 *
 * Enforces strict platform + browser exam rules:
 * - Android devices: ONLY genuine Google Chrome is allowed.
 * - Apple devices (iPhone/iPad iOS/iPadOS & Mac macOS): ONLY genuine Apple Safari
 *   or genuine Google Chrome (CriOS / Desktop Chrome) is allowed.
 * - Other desktop platforms (Windows / Linux / ChromeOS): ONLY genuine Google Chrome is allowed.
 *
 * Rejects built-in Android OEM browsers (Samsung Internet, Mi Browser, Vivo/OPPO/HeyTap,
 * Huawei Browser, Amazon Silk), in-app WebViews (Android WebView, iOS WKWebView, WhatsApp,
 * Instagram, Facebook, LINE, TikTok, Google App), Microsoft Edge, alternative browsers
 * (Firefox, Opera, Brave, Vivaldi, UC, DuckDuckGo, Arc, Yandex, etc.), AI browsers
 * (ChatGPT Atlas, Perplexity Comet, Dia), and automation agents (WebDriver/Headless).
 */

export type DevicePlatform =
  | "ANDROID"
  | "APPLE_IOS"
  | "APPLE_MACOS"
  | "WINDOWS"
  | "LINUX"
  | "CHROMEOS"
  | "UNKNOWN";

export interface NavigatorUABrandVersion {
  brand: string;
  version?: string;
}

export interface BrowserSignals {
  userAgent: string;
  brands?: NavigatorUABrandVersion[];
  secChUa?: string;
  secChUaPlatform?: string;
  maxTouchPoints?: number;
  isBrave?: boolean;
  webdriver?: boolean;
}

export interface DeviceInfo {
  platform: DevicePlatform;
  label: string;
  allowedBrowsersLabel: string;
}

export interface BrowserCheckResult {
  allowed: boolean;
  devicePlatform: DevicePlatform;
  deviceLabel: string;
  allowedBrowsersLabel: string;
  browserName: string;
  isBuiltInOrWebView: boolean;
  isAutomation: boolean;
  reason: string;
}

interface DisallowedBrowserRule {
  pattern: RegExp;
  name: string;
  isBuiltInOrWebView: boolean;
  isAutomation?: boolean;
}

const DISALLOWED_UA_RULES: DisallowedBrowserRule[] = [
  // Headless / AI Agent Automation
  {
    pattern: /HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium/i,
    name: "Browser Otomatisasi / Headless",
    isBuiltInOrWebView: false,
    isAutomation: true,
  },
  // Android WebView & In-App Browsers (Built-in / Embedded)
  {
    pattern: /;\s*wv\)/i,
    name: "Android System WebView (Browser Bawaan Aplikasi)",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\b(FBAN|FBAV|FB_IAB)\b/i,
    name: "Browser Bawaan Facebook",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bInstagram\b/i,
    name: "Browser Bawaan Instagram",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bLine\//i,
    name: "Browser Bawaan LINE",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bWhatsApp\b/i,
    name: "Browser Bawaan WhatsApp",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\b(TikTok|musical_ly|ByteLocale|BytedanceWebview)\b/i,
    name: "Browser Bawaan TikTok",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bGSA\//i,
    name: "Google App In-App Browser",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bSnapchat\b/i,
    name: "Browser Bawaan Snapchat",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bTelegram\b/i,
    name: "Browser Bawaan Telegram",
    isBuiltInOrWebView: true,
  },
  // OEM Built-in Mobile Browsers
  {
    pattern: /\bSamsungBrowser\//i,
    name: "Samsung Internet (Browser Bawaan)",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\b(MiuiBrowser|XiaoMi\/MiuiBrowser|Mint Browser)\b/i,
    name: "Mi Browser / Xiaomi (Browser Bawaan)",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\b(HeyTapBrowser|OppoBrowser|RealmeBrowser)\b/i,
    name: "OPPO / Realme Browser (Browser Bawaan)",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bVivoBrowser\b/i,
    name: "Vivo Browser (Browser Bawaan)",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\b(HuaweiBrowser|HBPC\/)\b/i,
    name: "Huawei Browser (Browser Bawaan)",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\bSilk\//i,
    name: "Amazon Silk (Browser Bawaan)",
    isBuiltInOrWebView: true,
  },
  // Desktop / Mobile Built-in & Alternative Browsers
  {
    pattern: /\b(Edg|EdgA|EdgiOS|Edge)\//i,
    name: "Microsoft Edge",
    isBuiltInOrWebView: true,
  },
  {
    pattern: /\b(OPR|Opera|OPiOS|OPT)\//i,
    name: "Opera Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\b(Firefox|FxiOS|Focus)\//i,
    name: "Mozilla Firefox",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\b(UCBrowser|UCWEB)\b/i,
    name: "UC Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\bVivaldi\//i,
    name: "Vivaldi Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\bYaBrowser\//i,
    name: "Yandex Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\bWhale\//i,
    name: "Naver Whale Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\b(DuckDuckGo|Ddg)\//i,
    name: "DuckDuckGo Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern:
      /\b(Puffin|PHX\/|Phoenix|Kiwi|AlohaBrowser|QQBrowser|baiduboxapp|SogouMobileBrowser|ArcMobile)\b/i,
    name: "Browser Pihak Ketiga Tidak Diizinkan",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\b(ChatGPTAtlas|ChatGPT\/|OpenAI\/|Perplexity\/|CometBrowser\/)/i,
    name: "AI Browser (ChatGPT Atlas / Perplexity)",
    isBuiltInOrWebView: false,
  },
  {
    pattern: /\b(Electron|NWjs)\//i,
    name: "Aplikasi Embedded / Electron",
    isBuiltInOrWebView: true,
  },
];

const DISALLOWED_BRAND_PATTERNS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /Microsoft Edge/i, name: "Microsoft Edge" },
  { pattern: /Opera/i, name: "Opera Browser" },
  { pattern: /Brave/i, name: "Brave Browser" },
  { pattern: /Samsung Internet/i, name: "Samsung Internet (Browser Bawaan)" },
  { pattern: /Vivaldi/i, name: "Vivaldi Browser" },
  { pattern: /Yandex/i, name: "Yandex Browser" },
  { pattern: /Arc/i, name: "Arc Browser" },
  {
    pattern: /ChatGPT|OpenAI|Atlas/i,
    name: "AI Browser (ChatGPT Atlas / OpenAI)",
  },
  { pattern: /Comet|Perplexity/i, name: "AI Browser (Comet / Perplexity)" },
  { pattern: /Dia\b/i, name: "AI Browser (Dia)" },
  { pattern: /HeadlessChrome/i, name: "Browser Otomatisasi / Headless" },
];

function parseSecChUaBrands(secChUa?: string): NavigatorUABrandVersion[] {
  if (!secChUa || !secChUa.trim()) {
    return [];
  }
  const brands: NavigatorUABrandVersion[] = [];
  const regex = /"([^"]+)"\s*;\s*v="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while (true) {
    match = regex.exec(secChUa);
    if (!match) break;
    brands.push({ brand: match[1], version: match[2] });
  }
  return brands;
}

/**
 * Detects device OS / platform from User-Agent, Sec-CH-UA-Platform, and touch points.
 */
export function detectDevicePlatform(signals: BrowserSignals): DeviceInfo {
  const ua = (signals.userAgent || "").trim();
  const platformHint = (signals.secChUaPlatform || "")
    .replaceAll('"', "")
    .trim();
  const touchPoints = signals.maxTouchPoints ?? 0;

  if (/\bAndroid\b/i.test(ua) || /^Android$/i.test(platformHint)) {
    return {
      platform: "ANDROID",
      label: "Android",
      allowedBrowsersLabel: "Google Chrome",
    };
  }

  if (
    /\b(iPhone|iPod|iPad)\b/i.test(ua) ||
    /^(iOS|iPadOS)$/i.test(platformHint) ||
    (/\bMacintosh\b/i.test(ua) && touchPoints > 1)
  ) {
    const isIpad =
      /\biPad\b/i.test(ua) ||
      /^iPadOS$/i.test(platformHint) ||
      (/\bMacintosh\b/i.test(ua) && touchPoints > 1);
    return {
      platform: "APPLE_IOS",
      label: isIpad ? "Apple iPad (iPadOS)" : "Apple iPhone (iOS)",
      allowedBrowsersLabel: "Apple Safari atau Google Chrome",
    };
  }

  if (
    /\b(Macintosh|Mac OS X|MacIntel)\b/i.test(ua) ||
    /^macOS$/i.test(platformHint)
  ) {
    return {
      platform: "APPLE_MACOS",
      label: "Apple Mac (macOS)",
      allowedBrowsersLabel: "Apple Safari atau Google Chrome",
    };
  }

  if (/\bCrOS\b/i.test(ua) || /^Chrome OS$/i.test(platformHint)) {
    return {
      platform: "CHROMEOS",
      label: "Chromebook (ChromeOS)",
      allowedBrowsersLabel: "Google Chrome",
    };
  }

  if (/\bWindows\b/i.test(ua) || /^Windows$/i.test(platformHint)) {
    return {
      platform: "WINDOWS",
      label: "Windows",
      allowedBrowsersLabel: "Google Chrome",
    };
  }

  if (/\bLinux\b/i.test(ua) || /^Linux$/i.test(platformHint)) {
    return {
      platform: "LINUX",
      label: "Linux",
      allowedBrowsersLabel: "Google Chrome",
    };
  }

  return {
    platform: "UNKNOWN",
    label: "Perangkat Tidak Dikenali",
    allowedBrowsersLabel: "Google Chrome",
  };
}

/**
 * Pure device-aware browser validation helper usable on both client and server.
 * - Android & non-Apple devices: ONLY Google Chrome.
 * - Apple devices (iPhone/iPad/Mac): ONLY Apple Safari or Google Chrome.
 */
export function detectBrowserFromSignals(
  signals: BrowserSignals,
): BrowserCheckResult {
  const ua = (signals.userAgent || "").trim();
  const device = detectDevicePlatform(signals);

  const makeResult = (
    allowed: boolean,
    browserName: string,
    reason: string,
    opts: { isBuiltInOrWebView?: boolean; isAutomation?: boolean } = {},
  ): BrowserCheckResult => ({
    allowed,
    devicePlatform: device.platform,
    deviceLabel: device.label,
    allowedBrowsersLabel: device.allowedBrowsersLabel,
    browserName,
    isBuiltInOrWebView: Boolean(opts.isBuiltInOrWebView),
    isAutomation: Boolean(opts.isAutomation),
    reason,
  });

  // 1. Block browser automation / AI browser agents immediately
  if (signals.webdriver === true) {
    return makeResult(
      false,
      "Browser Otomatisasi (WebDriver / AI Agent)",
      `Browser otomatisasi atau agen AI (WebDriver) terdeteksi pada ${device.label} dan diblokir. Gunakan ${device.allowedBrowsersLabel} resmi.`,
      { isAutomation: true },
    );
  }

  // 2. Block Brave browser (which hides itself in UA string)
  if (signals.isBrave === true) {
    return makeResult(
      false,
      "Brave Browser",
      `Terdeteksi Brave Browser pada perangkat ${device.label}. Ujian pada ${device.label} hanya diizinkan menggunakan ${device.allowedBrowsersLabel} resmi.`,
    );
  }

  // 3. Check User-Agent Client Hints (brands or Sec-CH-UA header; Safari does not send these)
  const brands =
    signals.brands && signals.brands.length > 0
      ? signals.brands
      : parseSecChUaBrands(signals.secChUa);

  if (brands.length > 0) {
    for (const b of brands) {
      for (const disallowed of DISALLOWED_BRAND_PATTERNS) {
        if (disallowed.pattern.test(b.brand)) {
          return makeResult(
            false,
            disallowed.name,
            `Terdeteksi ${disallowed.name} pada perangkat ${device.label}. Hanya ${device.allowedBrowsersLabel} resmi yang diizinkan.`,
            {
              isBuiltInOrWebView: /Edge|Samsung/i.test(disallowed.name),
              isAutomation: /Headless/i.test(disallowed.name),
            },
          );
        }
      }
    }

    const hasGoogleChromeBrand = brands.some((b) =>
      /Google Chrome/i.test(b.brand),
    );
    if (!hasGoogleChromeBrand) {
      const meaningfulBrand =
        brands.find((b) => !/not.*brand|chromium/i.test(b.brand))?.brand ||
        "Browser Chromium Non-Chrome";
      return makeResult(
        false,
        meaningfulBrand,
        `Terdeteksi ${meaningfulBrand} pada perangkat ${device.label}. Silakan buka ujian menggunakan ${device.allowedBrowsersLabel} resmi.`,
        { isBuiltInOrWebView: true },
      );
    }
  }

  // 4. Inspect User-Agent against known disallowed built-in OEM, WebView, AI, and alternative browsers
  for (const rule of DISALLOWED_UA_RULES) {
    if (rule.pattern.test(ua)) {
      return makeResult(
        false,
        rule.name,
        `Terdeteksi ${rule.name} pada perangkat ${device.label}. Perangkat ${device.label} hanya diizinkan menggunakan ${device.allowedBrowsersLabel} resmi.`,
        {
          isBuiltInOrWebView: rule.isBuiltInOrWebView,
          isAutomation: rule.isAutomation,
        },
      );
    }
  }

  // 5. Detect Android generic WebView ("Version/4.0 Chrome/...")
  if (
    device.platform === "ANDROID" &&
    /\bVersion\/\d/i.test(ua) &&
    /\bChrome\//i.test(ua)
  ) {
    return makeResult(
      false,
      "Android WebView (Browser Bawaan)",
      "Terdeteksi browser bawaan / WebView pada perangkat Android. Perangkat Android hanya diizinkan menggunakan aplikasi Google Chrome resmi.",
      { isBuiltInOrWebView: true },
    );
  }

  // 6. Apple iOS / iPadOS devices: ONLY genuine Apple Safari or Google Chrome (CriOS) allowed
  if (device.platform === "APPLE_IOS") {
    if (/\bCriOS\/\d+/i.test(ua)) {
      return makeResult(
        true,
        "Google Chrome (iOS)",
        `Google Chrome pada ${device.label} terverifikasi.`,
      );
    }

    // Genuine Apple Safari on iOS/iPadOS always includes Version/X and Safari/X without Chrome/
    if (
      /\bVersion\/\d+/i.test(ua) &&
      /\bSafari\/\d+/i.test(ua) &&
      !/\bChrome\/\d+/i.test(ua)
    ) {
      return makeResult(
        true,
        "Apple Safari (iOS)",
        `Apple Safari pada ${device.label} terverifikasi.`,
      );
    }

    // Embedded iOS WKWebView (missing Version/ or Safari/) or unsupported iOS browser
    return makeResult(
      false,
      "iOS In-App WebView / Browser Tidak Didukung",
      `Terdeteksi WebView dalam aplikasi atau browser selain Safari/Chrome pada ${device.label}. Buka alamat ujian langsung di aplikasi Apple Safari atau Google Chrome resmi.`,
      { isBuiltInOrWebView: true },
    );
  }

  // 7. Apple macOS devices: ONLY genuine Apple Safari or Google Chrome allowed
  if (device.platform === "APPLE_MACOS") {
    if (
      /\bVersion\/\d+/i.test(ua) &&
      /\bSafari\/\d+/i.test(ua) &&
      !/\bChrome\/\d+/i.test(ua)
    ) {
      return makeResult(
        true,
        "Apple Safari (macOS)",
        `Apple Safari pada ${device.label} terverifikasi.`,
      );
    }

    if (/\bChrome\/\d+/i.test(ua)) {
      return makeResult(
        true,
        "Google Chrome (macOS)",
        `Google Chrome pada ${device.label} terverifikasi.`,
      );
    }

    return makeResult(
      false,
      "Browser Tidak Didukung (macOS)",
      `Browser pada ${device.label} tidak diizinkan. Gunakan Apple Safari atau Google Chrome resmi.`,
      { isBuiltInOrWebView: true },
    );
  }

  // 8. Android & all non-Apple devices (Windows, Linux, ChromeOS): ONLY genuine Google Chrome allowed
  if (/\bSafari\/\d+/i.test(ua) && !/\bChrome\/\d+/i.test(ua)) {
    return makeResult(
      false,
      "Browser Berbasis WebKit / Safari Non-Apple",
      `Browser ini tidak diizinkan pada perangkat ${device.label}. Gunakan Google Chrome resmi.`,
      { isBuiltInOrWebView: true },
    );
  }

  if (/\bChrome\/\d+/i.test(ua)) {
    const label =
      device.platform === "ANDROID"
        ? "Google Chrome (Android)"
        : "Google Chrome";
    return makeResult(
      true,
      label,
      `${label} pada perangkat ${device.label} terverifikasi.`,
    );
  }

  return makeResult(
    false,
    "Browser Tidak Dikenali",
    `Browser pada perangkat ${device.label} tidak dikenali. Hanya ${device.allowedBrowsersLabel} resmi yang diizinkan.`,
    { isBuiltInOrWebView: true },
  );
}

/**
 * Runs device-aware browser verification in the current browser environment.
 */
export function checkCurrentBrowser(): BrowserCheckResult {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      allowed: true,
      devicePlatform: "UNKNOWN",
      deviceLabel: "SSR",
      allowedBrowsersLabel: "Google Chrome",
      browserName: "SSR",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason: "Server-side render pass-through.",
    };
  }

  const nav = navigator as Navigator & {
    userAgentData?: {
      brands?: NavigatorUABrandVersion[];
      platform?: string;
    };
    brave?: { isBrave?: () => Promise<boolean> };
  };

  return detectBrowserFromSignals({
    userAgent: nav.userAgent || "",
    brands: nav.userAgentData?.brands,
    secChUaPlatform: nav.userAgentData?.platform,
    maxTouchPoints: nav.maxTouchPoints || 0,
    isBrave: Boolean(nav.brave),
    webdriver: Boolean(nav.webdriver),
  });
}

/**
 * Server-side HTTP header validation for exam start endpoints (defense-in-depth).
 * Allows empty User-Agent only in automated unit test environments.
 */
export function checkServerRequestBrowser(
  headers: Headers,
): BrowserCheckResult {
  const userAgent = headers.get("user-agent") || "";
  const secChUa = headers.get("sec-ch-ua") || "";
  const secChUaPlatform = headers.get("sec-ch-ua-platform") || "";

  if (!userAgent.trim() && !secChUa.trim() && process.env.NODE_ENV === "test") {
    return {
      allowed: true,
      devicePlatform: "UNKNOWN",
      deviceLabel: "Test Runner",
      allowedBrowsersLabel: "Google Chrome",
      browserName: "Test Runner",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason: "Test environment without browser headers.",
    };
  }

  return detectBrowserFromSignals({
    userAgent,
    secChUa,
    secChUaPlatform,
  });
}
