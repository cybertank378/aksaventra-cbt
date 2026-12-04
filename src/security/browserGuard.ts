/**
 * Aksaventra CBT Chrome-Only Browser Enforcement Guard
 *
 * Enforces that all exams MUST run inside genuine Google Chrome
 * (Desktop Chrome, Android Chrome, or iOS Chrome / CriOS).
 * Rejects built-in OEM browsers (Samsung Internet, Mi Browser, Vivo/OPPO/HeyTap,
 * Huawei Browser, Safari, Microsoft Edge), in-app WebViews, alternative browsers
 * (Firefox, Opera, Brave, Vivaldi, UC, DuckDuckGo, Arc, Yandex, etc.), and
 * automated / headless AI browser agents (Playwright, Puppeteer, Selenium).
 */

export interface NavigatorUABrandVersion {
  brand: string;
  version?: string;
}

export interface BrowserSignals {
  userAgent: string;
  brands?: NavigatorUABrandVersion[];
  secChUa?: string;
  isBrave?: boolean;
  webdriver?: boolean;
}

export interface BrowserCheckResult {
  allowed: boolean;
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
    pattern: /\bDuckDuckGo\//i,
    name: "DuckDuckGo Browser",
    isBuiltInOrWebView: false,
  },
  {
    pattern:
      /\b(Puffin|PHX\/|Phoenix|Kiwi|AlohaBrowser|QQBrowser|baiduboxapp|SogouMobileBrowser)\b/i,
    name: "Browser Pihak Ketiga Non-Chrome",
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
 * Pure browser validation helper usable on both client and server.
 */
export function detectBrowserFromSignals(
  signals: BrowserSignals,
): BrowserCheckResult {
  const ua = (signals.userAgent || "").trim();

  // 1. Block browser automation / AI browser agents immediately
  if (signals.webdriver === true) {
    return {
      allowed: false,
      browserName: "Browser Otomatisasi (WebDriver / AI Agent)",
      isBuiltInOrWebView: false,
      isAutomation: true,
      reason:
        "Browser otomatisasi atau agen AI (WebDriver) terdeteksi dan diblokir. Gunakan Google Chrome resmi.",
    };
  }

  // 2. Block Brave browser (which hides itself in UA string)
  if (signals.isBrave === true) {
    return {
      allowed: false,
      browserName: "Brave Browser",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason:
        "Terdeteksi Brave Browser. Seluruh ujian wajib dikerjakan menggunakan Google Chrome resmi.",
    };
  }

  // 3. Check User-Agent Client Hints (brands or Sec-CH-UA header)
  const brands =
    signals.brands && signals.brands.length > 0
      ? signals.brands
      : parseSecChUaBrands(signals.secChUa);

  if (brands.length > 0) {
    for (const b of brands) {
      for (const disallowed of DISALLOWED_BRAND_PATTERNS) {
        if (disallowed.pattern.test(b.brand)) {
          return {
            allowed: false,
            browserName: disallowed.name,
            isBuiltInOrWebView: /Edge|Samsung/i.test(disallowed.name),
            isAutomation: /Headless/i.test(disallowed.name),
            reason: `Terdeteksi ${disallowed.name}. Ujian hanya dapat dikerjakan melalui Google Chrome resmi.`,
          };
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
      return {
        allowed: false,
        browserName: meaningfulBrand,
        isBuiltInOrWebView: true,
        isAutomation: false,
        reason: `Terdeteksi ${meaningfulBrand} (bukan Google Chrome resmi). Silakan buka ujian menggunakan Google Chrome.`,
      };
    }
  }

  // 4. Inspect User-Agent against known disallowed built-in, WebView, and alternative browsers
  for (const rule of DISALLOWED_UA_RULES) {
    if (rule.pattern.test(ua)) {
      return {
        allowed: false,
        browserName: rule.name,
        isBuiltInOrWebView: rule.isBuiltInOrWebView,
        isAutomation: Boolean(rule.isAutomation),
        reason: `Terdeteksi ${rule.name}. Seluruh ujian wajib menggunakan Google Chrome resmi, bukan browser bawaan atau browser lain.`,
      };
    }
  }

  // 5. Detect Android generic WebView ("Version/4.0 Chrome/...")
  if (
    /\bAndroid\b/i.test(ua) &&
    /\bVersion\/\d/i.test(ua) &&
    /\bChrome\//i.test(ua)
  ) {
    return {
      allowed: false,
      browserName: "Android WebView (Browser Bawaan)",
      isBuiltInOrWebView: true,
      isAutomation: false,
      reason:
        "Terdeteksi browser bawaan / WebView Android. Silakan buka alamat ujian langsung di aplikasi Google Chrome.",
    };
  }

  // 6. Accept genuine Google Chrome on iOS (CriOS/)
  if (/\bCriOS\/\d+/i.test(ua)) {
    return {
      allowed: true,
      browserName: "Google Chrome (iOS)",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason: "Google Chrome (iOS) terverifikasi.",
    };
  }

  // 7. Detect Safari (macOS / iOS built-in browser without Chrome/CriOS)
  if (/\bSafari\/\d+/i.test(ua) && !/\bChrome\/\d+/i.test(ua)) {
    return {
      allowed: false,
      browserName: "Apple Safari (Browser Bawaan)",
      isBuiltInOrWebView: true,
      isAutomation: false,
      reason:
        "Terdeteksi Safari (browser bawaan perangkat Apple). Seluruh ujian wajib menggunakan Google Chrome resmi.",
    };
  }

  // 8. Accept genuine Google Chrome on Desktop / Android / ChromeOS
  if (/\bChrome\/\d+/i.test(ua)) {
    return {
      allowed: true,
      browserName: "Google Chrome",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason: "Google Chrome terverifikasi.",
    };
  }

  return {
    allowed: false,
    browserName: "Browser Tidak Dikenali",
    isBuiltInOrWebView: true,
    isAutomation: false,
    reason:
      "Browser Anda tidak dikenali sebagai Google Chrome resmi. Silakan buka ujian menggunakan Google Chrome.",
  };
}

/**
 * Runs Chrome-only verification in the current browser environment.
 */
export function checkCurrentBrowser(): BrowserCheckResult {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      allowed: true,
      browserName: "SSR",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason: "Server-side render pass-through.",
    };
  }

  const nav = navigator as Navigator & {
    userAgentData?: { brands?: NavigatorUABrandVersion[] };
    brave?: { isBrave?: () => Promise<boolean> };
  };

  return detectBrowserFromSignals({
    userAgent: nav.userAgent || "",
    brands: nav.userAgentData?.brands,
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

  if (!userAgent.trim() && !secChUa.trim() && process.env.NODE_ENV === "test") {
    return {
      allowed: true,
      browserName: "Test Runner",
      isBuiltInOrWebView: false,
      isAutomation: false,
      reason: "Test environment without browser headers.",
    };
  }

  return detectBrowserFromSignals({
    userAgent,
    secChUa,
  });
}
