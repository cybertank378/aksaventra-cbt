/**
 * Aksaventra CBT AI Usage & Assistance Detector
 *
 * Detects multi-vector AI cheating attempts inside active CBT exams:
 * 1. Explicit ChatGPT / OpenAI, Google Gemini / Bard, Claude, DeepSeek, Copilot,
 *    Perplexity, Grok, Meta AI, Brainly, Gauth, Monica, Sider, Merlin, MaxAI, Harpa,
 *    Grammarly AI, QuillBot extensions, overlays, embedded iframes, and direct AI referrers.
 * 2. AI browser automation / agents (navigator.webdriver, known extension globals).
 * 3. AI sidebar / Ask Gemini / ChatGPT desktop / screen-capture keyboard shortcuts.
 * 4. Clipboard HTML source fingerprinting (detects content copied from ChatGPT,
 *    Google Gemini, Claude, DeepSeek, Copilot, Perplexity) + burst text injection.
 * 5. AI watermark zero-width characters, AI URLs, & explicit chatbot boilerplate.
 * 6. Side-panel (Chrome Ask Gemini side panel) / split-screen AI layout while exam runs.
 */

export type AiDetectionSignalType =
  | "AI_EXTENSION_DOM"
  | "AI_GLOBAL_RUNTIME"
  | "AI_REFERRER"
  | "AI_SHORTCUT"
  | "AI_CLIPBOARD_SOURCE"
  | "AI_PASTE_OR_INJECTION"
  | "AI_TEXT_SIGNATURE"
  | "AI_SIDEBAR_OR_SPLIT_SCREEN";

export interface AiDetectionEvent {
  signalType: AiDetectionSignalType;
  summary: string;
  evidence: string;
  severity: "MEDIUM" | "HIGH";
  detectedAt: number;
}

export interface AiDetectorOptions {
  onDetect: (event: AiDetectionEvent) => void;
  enableSidePanelCheck?: boolean;
  scanIntervalMs?: number;
}

const KNOWN_AI_DOMAINS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /\b(chatgpt\.com|chat\.openai\.com|openai\.com)\b/i,
    label: "ChatGPT / OpenAI",
  },
  {
    pattern:
      /\b(gemini\.google\.com|bard\.google\.com|aistudio\.google\.com)\b/i,
    label: "Google Gemini",
  },
  {
    pattern: /\b(claude\.ai|anthropic\.com)\b/i,
    label: "Claude AI",
  },
  {
    pattern: /\b(chat\.deepseek\.com|deepseek\.com)\b/i,
    label: "DeepSeek AI",
  },
  {
    pattern: /\b(copilot\.microsoft\.com|bing\.com\/chat)\b/i,
    label: "Microsoft Copilot",
  },
  { pattern: /\bperplexity\.ai\b/i, label: "Perplexity AI" },
  { pattern: /\b(grok\.com|x\.ai)\b/i, label: "Grok AI" },
  { pattern: /\bmeta\.ai\b/i, label: "Meta AI" },
  { pattern: /\bpoe\.com\b/i, label: "Poe AI" },
  { pattern: /\b(gauthmath\.com|gauth\.ai)\b/i, label: "Gauth AI" },
  { pattern: /\bbrainly\.(co\.id|com)\b/i, label: "Brainly" },
  {
    pattern: /\b(cici\.ai|coze\.com|character\.ai|quillbot\.com)\b/i,
    label: "Chatbot AI",
  },
];

const KNOWN_AI_EXTENSION_SIGNATURES: Array<{ pattern: RegExp; label: string }> =
  [
    {
      pattern:
        /\b(chatgpt|chat-gpt|openai)[-_]?(sidebar|box|ext|extension|helper|overlay|assistant|widget|panel|root|popup|btn|button|id)?\b/i,
      label: "ChatGPT / OpenAI",
    },
    {
      pattern:
        /\b(google[-_]?gemini|ask[-_]?gemini|gemini[-_]?(ai|sidebar|overlay|assistant|ext|extension|panel|root|widget|drawer|button|id)|bard[-_]?(ai|ext|sidebar|overlay|id))\b/i,
      label: "Google Gemini",
    },
    {
      pattern:
        /\bclaude[-_]?(ai|sidebar|overlay|assistant|ext|extension|panel|root|widget|id)\b/i,
      label: "Claude AI",
    },
    {
      pattern:
        /\bdeepseek[-_]?(ai|sidebar|overlay|assistant|ext|extension|panel|root|id)?\b/i,
      label: "DeepSeek AI",
    },
    {
      pattern:
        /\bcopilot[-_]?(ai|sidebar|overlay|assistant|ext|extension|panel|root|widget|id)\b/i,
      label: "Microsoft Copilot",
    },
    {
      pattern:
        /\b(grok|meta[-_]?ai|poe)[-_]?(ai|sidebar|overlay|assistant|ext|extension|panel|root|id)\b/i,
      label: "AI Assistant Sidebar",
    },
    { pattern: /\bmonica[-_]?/i, label: "Monica AI" },
    { pattern: /\bsider[-_]?(ai|sidebar|root|ext)/i, label: "Sider AI" },
    { pattern: /\bmerlin[-_]?(ai|root|app|sidebar)/i, label: "Merlin AI" },
    { pattern: /\bmaxai[-_]?/i, label: "MaxAI" },
    { pattern: /\bharpa[-_]?(ai|root|sidebar)/i, label: "Harpa AI" },
    {
      pattern: /\bperplexity[-_]?(ext|sidebar|overlay|ai|id)/i,
      label: "Perplexity AI",
    },
    {
      pattern: /\bgrammarly[-_]?(extension|desktop|mirror|shadow)/i,
      label: "Grammarly AI",
    },
    { pattern: /\bquillbot[-_]?/i, label: "QuillBot AI" },
    { pattern: /\b(gauth|gauthmath)[-_]?/i, label: "Gauth AI" },
    { pattern: /\bquestionai[-_]?/i, label: "QuestionAI" },
    { pattern: /\bcoursology[-_]?/i, label: "Coursology AI" },
    { pattern: /\bblackbox[-_]?(ai|ext)/i, label: "Blackbox AI" },
    { pattern: /\bliner[-_]?(ai|copilot|ext)/i, label: "Liner AI" },
    { pattern: /\bwordtune[-_]?/i, label: "Wordtune AI" },
    { pattern: /\bcompose[-_]?ai\b/i, label: "Compose AI" },
    {
      pattern: /\b(caktus|chegg|brainly)[-_]?(ai|ext|helper)/i,
      label: "Homework AI Helper",
    },
  ];

const KNOWN_AI_WINDOW_GLOBALS: Array<{ key: string; label: string }> = [
  { key: "__CHATGPT__", label: "ChatGPT / OpenAI" },
  { key: "__CHATGPT_SIDEBAR__", label: "ChatGPT / OpenAI" },
  { key: "__OPENAI__", label: "ChatGPT / OpenAI" },
  { key: "__GEMINI__", label: "Google Gemini" },
  { key: "__GOOGLE_GEMINI__", label: "Google Gemini" },
  { key: "__BARD__", label: "Google Gemini" },
  { key: "__CLAUDE__", label: "Claude AI" },
  { key: "__DEEPSEEK__", label: "DeepSeek AI" },
  { key: "__COPILOT__", label: "Microsoft Copilot" },
  { key: "__PERPLEXITY__", label: "Perplexity AI" },
  { key: "__GROK__", label: "Grok AI" },
  { key: "__MONICA__", label: "Monica AI" },
  { key: "__SIDER__", label: "Sider AI" },
  { key: "__MERLIN__", label: "Merlin AI" },
  { key: "__HARPA__", label: "Harpa AI" },
  { key: "__MAXAI__", label: "MaxAI" },
  { key: "__GRAMMARLY__", label: "Grammarly AI" },
  { key: "__QUILLBOT__", label: "QuillBot AI" },
];

const ZERO_WIDTH_WATERMARK_REGEX =
  /(?:\u200B|\u200C|\u200D|\u2060|\uFEFF|\u202F)/;

const AI_BOILERPLATE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern:
      /\b(saya adalah chatgpt|i am chatgpt|created by openai|dikembangkan oleh openai|trained by openai|dilatih oleh openai)\b/i,
    label: "Identitas respons ChatGPT / OpenAI",
  },
  {
    pattern:
      /\b(saya (adalah )?gemini|halo[,!]?\s*saya gemini|i am gemini|trained by google|dikembangkan oleh google|model bahasa besar.*google|large language model.*google)\b/i,
    label: "Identitas respons Google Gemini",
  },
  {
    pattern:
      /\b(saya (adalah )?(claude|deepseek)|i am (claude|deepseek)|created by anthropic|dikembangkan oleh (anthropic|deepseek))\b/i,
    label: "Identitas respons Claude / DeepSeek AI",
  },
  {
    pattern:
      /\b(as an ai( language model)?|sebagai (sebuah )?model bahasa ai|sebagai asisten ai)\b/i,
    label: "Frasa identitas AI",
  },
  {
    pattern:
      /^(tentu[,!.]?\s+(berikut|ini adalah)|certainly[!,.]?\s+here\s+is|sure[,!.]?\s+here'?s)/i,
    label: "Pembuka respons chatbot AI",
  },
  {
    pattern: /\b(berikut (adalah )?(jawaban|penjelasan lengkap)(nya)?:\s*\n)/i,
    label: "Format jawaban chatbot AI",
  },
  {
    pattern: /(^|\n)###\s+.+\n+\*\*1\.\s+/m,
    label: "Format Markdown terstruktur khas AI",
  },
];

const CLIPBOARD_HTML_AI_SIGNATURES: Array<{
  label: string;
  evidence: string;
  match: (html: string) => boolean;
}> = [
  {
    label: "ChatGPT / OpenAI",
    evidence: "clipboard_html_chatgpt_signature",
    match: (html) =>
      (/data-start="\d+"/i.test(html) && /data-end="\d+"/i.test(html)) ||
      /\b(data-is-last-node|data-is-only-node|agent-turn)\b/i.test(html) ||
      /data-message-author-role=["']assistant["']/i.test(html) ||
      /\b(chatgpt\.com|chat\.openai\.com)\b/i.test(html),
  },
  {
    label: "Google Gemini",
    evidence: "clipboard_html_gemini_signature",
    match: (html) =>
      /\bdata-path-to-node=["'][\d,]+["']/i.test(html) ||
      /\b(model-response-text|markdown-main-panel)\b/i.test(html) ||
      /\b(gemini\.google\.com|bard\.google\.com|aistudio\.google\.com)\b/i.test(
        html,
      ),
  },
  {
    label: "Claude AI",
    evidence: "clipboard_html_claude_signature",
    match: (html) =>
      /\bfont-claude-(message|response)\b/i.test(html) ||
      /\bclaude\.ai\b/i.test(html),
  },
  {
    label: "DeepSeek AI",
    evidence: "clipboard_html_deepseek_signature",
    match: (html) =>
      /\bds-markdown\b/i.test(html) || /\bdeepseek\.com\b/i.test(html),
  },
  {
    label: "Microsoft Copilot",
    evidence: "clipboard_html_copilot_signature",
    match: (html) =>
      /\bcib-message\b/i.test(html) ||
      /\bcopilot\.microsoft\.com\b/i.test(html),
  },
  {
    label: "Perplexity AI",
    evidence: "clipboard_html_perplexity_signature",
    match: (html) => /\bperplexity\.ai\b/i.test(html),
  },
  {
    label: "Brainly / Gauth AI",
    evidence: "clipboard_html_homework_ai_signature",
    match: (html) =>
      /\b(gauthmath\.com|gauth\.ai|brainly\.(co\.id|com))\b/i.test(html),
  },
];

/**
 * Inspects clipboard `text/html` payload on paste for source HTML fingerprints
 * left by ChatGPT, Google Gemini, Claude, DeepSeek, Copilot, Perplexity, or homework AI sites.
 */
export function analyzeClipboardHtmlForAiSource(
  html: string,
): AiDetectionEvent | null {
  const trimmed = html.trim();
  if (!trimmed) {
    return null;
  }

  for (const sig of CLIPBOARD_HTML_AI_SIGNATURES) {
    if (sig.match(trimmed)) {
      return {
        signalType: "AI_CLIPBOARD_SOURCE",
        summary: `Terdeteksi tempelan jawaban yang disalin dari ${sig.label}`,
        evidence: sig.evidence,
        severity: "HIGH",
        detectedAt: Date.now(),
      };
    }
  }

  return null;
}

/**
 * Scans the current DOM and Window globals for injected AI browser extensions,
 * chrome-extension:// iframes/scripts, and automation runtimes.
 */
export function scanDocumentForAiExtensions(
  doc: Document | undefined = typeof document !== "undefined"
    ? document
    : undefined,
  win: Window | undefined = typeof window !== "undefined" ? window : undefined,
): AiDetectionEvent[] {
  const findings: AiDetectionEvent[] = [];
  const seenLabels = new Set<string>();
  const now = Date.now();

  const pushFinding = (
    signalType: AiDetectionSignalType,
    label: string,
    summary: string,
    evidence: string,
    severity: "MEDIUM" | "HIGH" = "HIGH",
  ) => {
    const key = `${signalType}:${label}`;
    if (seenLabels.has(key)) return;
    seenLabels.add(key);
    findings.push({
      signalType,
      summary,
      evidence,
      severity,
      detectedAt: now,
    });
  };

  // 1. Check automation & known AI extension globals on Window
  if (win) {
    if (win.navigator?.webdriver === true) {
      pushFinding(
        "AI_GLOBAL_RUNTIME",
        "webdriver",
        "Browser otomatisasi / agen AI (WebDriver) terdeteksi",
        "navigator.webdriver=true",
      );
    }

    const winRecord = win as unknown as Record<string, unknown>;
    for (const item of KNOWN_AI_WINDOW_GLOBALS) {
      if (winRecord[item.key] !== undefined) {
        pushFinding(
          "AI_GLOBAL_RUNTIME",
          item.label,
          `Runtime ekstensi AI terdeteksi (${item.label})`,
          `window.${item.key}`,
        );
      }
    }
  }

  if (!doc) {
    return findings;
  }

  // 2. Check if exam page was opened directly from a known AI website (document.referrer)
  const referrer = (doc.referrer || "").trim();
  if (referrer) {
    for (const domain of KNOWN_AI_DOMAINS) {
      if (domain.pattern.test(referrer)) {
        pushFinding(
          "AI_REFERRER",
          domain.label,
          `Halaman ujian dibuka langsung dari situs AI (${domain.label})`,
          `referrer=${referrer.slice(0, 96)}`,
        );
      }
    }
  }

  // 3. Detect injected chrome-extension://, moz-extension://, or embedded AI domain iframes/scripts/links
  const extensionNodes = doc.querySelectorAll(
    'iframe[src^="chrome-extension://"], script[src^="chrome-extension://"], link[href^="chrome-extension://"], iframe[src^="moz-extension://"], script[src^="moz-extension://"]',
  );
  if (extensionNodes.length > 0) {
    const first = extensionNodes[0];
    const src =
      first.getAttribute("src") || first.getAttribute("href") || "extension";
    pushFinding(
      "AI_EXTENSION_DOM",
      "injected-extension-frame",
      "Ekstensi browser menyuntikkan elemen ke halaman ujian",
      `${first.tagName.toLowerCase()}[${src.slice(0, 64)}]`,
    );
  }

  const externalResourceNodes = doc.querySelectorAll(
    "iframe[src], script[src], link[href]",
  );
  for (const node of Array.from(externalResourceNodes)) {
    const src = node.getAttribute("src") || node.getAttribute("href") || "";
    if (!src) continue;
    for (const domain of KNOWN_AI_DOMAINS) {
      if (domain.pattern.test(src)) {
        pushFinding(
          "AI_EXTENSION_DOM",
          domain.label,
          `Elemen tersemat dari layanan AI terdeteksi (${domain.label})`,
          `${node.tagName.toLowerCase()}[${src.slice(0, 96)}]`,
        );
      }
    }
  }

  // 4. Inspect top-level children of <html> and <body> + custom elements for known AI overlays
  const candidateElements: Element[] = [];
  if (doc.documentElement) {
    candidateElements.push(...Array.from(doc.documentElement.children));
  }
  if (doc.body) {
    candidateElements.push(...Array.from(doc.body.children));
  }

  // Also check explicit ChatGPT / Gemini / Grammarly / AI attributes anywhere in document
  const attrMatches = doc.querySelectorAll(
    "grammarly-desktop-integration, grammarly-extension, [data-chatgpt-extension], [data-chatgpt-id], [data-openai-id], [data-gemini-id], [data-gemini-extension], [data-claude-id], [data-deepseek-id], [data-copilot-id], [data-monica-id], [data-sider-root], [data-merlin-id], [data-harpa-id], [data-maxai-id], [data-quillbot-id]",
  );
  candidateElements.push(...Array.from(attrMatches));

  for (const el of candidateElements) {
    const tag = el.tagName.toLowerCase();
    const id = el.id || "";
    const className = typeof el.className === "string" ? el.className : "";
    const attrNames = el.getAttributeNames().join(" ");
    const combined = `${tag} ${id} ${className} ${attrNames}`;

    for (const sig of KNOWN_AI_EXTENSION_SIGNATURES) {
      if (sig.pattern.test(combined)) {
        pushFinding(
          "AI_EXTENSION_DOM",
          sig.label,
          `Ekstensi AI terdeteksi pada halaman (${sig.label})`,
          `<${tag}${id ? `#${id}` : ""}>`,
        );
      }
    }
  }

  return findings;
}

/**
 * Checks whether a KeyboardEvent matches known AI sidebar, copilot, or screen-capture shortcuts.
 */
export function isAiAssistantShortcut(event: KeyboardEvent): {
  blocked: boolean;
  label?: string;
} {
  const key = (event.key || "").toUpperCase();
  const code = event.code || "";
  const isCtrlOrMeta = event.ctrlKey || event.metaKey;

  // Monica / Merlin AI sidebar: Ctrl+M or Alt+M
  if ((isCtrlOrMeta || event.altKey) && !event.shiftKey && key === "M") {
    return { blocked: true, label: "Shortcut Sidebar AI (Ctrl/Alt+M)" };
  }

  // MaxAI / Sider AI sidebar: Alt+J or Ctrl+J
  if ((isCtrlOrMeta || event.altKey) && !event.shiftKey && key === "J") {
    return { blocked: true, label: "Shortcut Sidebar AI (Ctrl/Alt+J)" };
  }

  // Google Gemini / ChatGPT quick assistant shortcut: Alt+G or Ctrl+Shift+G
  if (
    (event.altKey && !isCtrlOrMeta && key === "G") ||
    (isCtrlOrMeta && event.shiftKey && key === "G")
  ) {
    return {
      blocked: true,
      label: "Shortcut Asisten AI / Gemini / ChatGPT (Alt+G / Ctrl+Shift+G)",
    };
  }

  // Harpa / AskAI: Alt+A or Ctrl+Shift+A
  if (
    (event.altKey && !isCtrlOrMeta && key === "A") ||
    (isCtrlOrMeta && event.shiftKey && key === "A")
  ) {
    return {
      blocked: true,
      label: "Shortcut Asisten AI (Alt+A / Ctrl+Shift+A)",
    };
  }

  // Copilot / ChatGPT Desktop launcher: Alt+Space or Ctrl/Meta+Shift+Space
  if (
    (event.altKey || (isCtrlOrMeta && event.shiftKey)) &&
    (code === "Space" || key === " ")
  ) {
    return { blocked: true, label: "Shortcut Launcher AI (Alt/Shift+Space)" };
  }

  // Quick AI overlay capture: Ctrl+Shift+Y / Ctrl+Shift+L
  if (isCtrlOrMeta && event.shiftKey && (key === "Y" || key === "L")) {
    return {
      blocked: true,
      label: `Shortcut Overlay AI (Ctrl+Shift+${key})`,
    };
  }

  // Screen capture to AI tools (Snipping Tool / macOS capture / PrintScreen)
  if (
    key === "PRINTSCREEN" ||
    code === "PrintScreen" ||
    (event.metaKey &&
      event.shiftKey &&
      (key === "S" || key === "3" || key === "4" || key === "5"))
  ) {
    return { blocked: true, label: "Shortcut Tangkapan Layar" };
  }

  return { blocked: false };
}

/**
 * Analyzes student text input for sudden synthetic/AI burst injection,
 * zero-width AI watermarks, or explicit chatbot boilerplate phrases.
 */
export function analyzeTextForAiSignals(
  text: string,
  deltaChars = 0,
  elapsedMs = 1000,
): AiDetectionEvent | null {
  const now = Date.now();
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }

  // 1. Sudden burst insertion (>= 45 chars in < 350ms is physically impossible for normal typing)
  if (deltaChars >= 45 && elapsedMs >= 0 && elapsedMs < 350) {
    return {
      signalType: "AI_PASTE_OR_INJECTION",
      summary: `Injeksi atau tempelan teks instan terdeteksi (+${deltaChars} karakter dalam ${elapsedMs}ms)`,
      evidence: `delta=${deltaChars},elapsedMs=${elapsedMs}`,
      severity: "HIGH",
      detectedAt: now,
    };
  }

  // 2. Invisible zero-width / narrow no-break characters common in copied LLM output
  if (trimmed.length >= 20 && ZERO_WIDTH_WATERMARK_REGEX.test(trimmed)) {
    return {
      signalType: "AI_TEXT_SIGNATURE",
      summary:
        "Karakter tersembunyi (watermark/salinan dari alat AI) terdeteksi pada jawaban",
      evidence: "zero_width_or_llm_spacing_detected",
      severity: "HIGH",
      detectedAt: now,
    };
  }

  // 3. Pasted or typed direct AI service URLs (ChatGPT, Gemini, Claude, DeepSeek, etc.)
  for (const domain of KNOWN_AI_DOMAINS) {
    if (domain.pattern.test(trimmed)) {
      return {
        signalType: "AI_TEXT_SIGNATURE",
        summary: `Tautan atau referensi situs AI terdeteksi (${domain.label})`,
        evidence: `ai_domain:${domain.label}`,
        severity: "HIGH",
        detectedAt: now,
      };
    }
  }

  // 4. Explicit AI chatbot response patterns
  for (const sig of AI_BOILERPLATE_PATTERNS) {
    if (sig.pattern.test(trimmed)) {
      return {
        signalType: "AI_TEXT_SIGNATURE",
        summary: `Pola teks khas AI terdeteksi (${sig.label})`,
        evidence: sig.label,
        severity: "HIGH",
        detectedAt: now,
      };
    }
  }

  return null;
}

/**
 * Detects desktop browser side-panels (Chrome Gemini side panel, AI extension sidebars,
 * docked DevTools), desktop split-screen, and mobile Android split-screen / floating windows.
 */
export function checkWindowSidePanelOrSplitScreen(
  win: Window | undefined = typeof window !== "undefined" ? window : undefined,
): AiDetectionEvent | null {
  if (!win || !win.screen) {
    return null;
  }

  const availWidth = win.screen.availWidth || 0;
  const availHeight = win.screen.availHeight || 0;
  const outerWidth = win.outerWidth || 0;
  const outerHeight = win.outerHeight || 0;
  const innerWidth = win.innerWidth || 0;

  if (availWidth <= 0 || outerWidth <= 0 || innerWidth <= 0) {
    return null;
  }

  // A. Mobile / Tablet split-screen & floating-window checks (< 1024px)
  if (availWidth < 1024) {
    if (availHeight <= 0 || outerHeight <= 0) {
      return null;
    }

    const screenLong = Math.max(availWidth, availHeight);
    const screenShort = Math.min(availWidth, availHeight);
    const winLong = Math.max(outerWidth, outerHeight);
    const winShort = Math.min(outerWidth, outerHeight);

    const activeEl = win.document?.activeElement;
    const activeTag = activeEl?.tagName?.toUpperCase() || "";
    const isEditableFocused =
      activeTag === "INPUT" ||
      activeTag === "TEXTAREA" ||
      (activeEl instanceof HTMLElement && activeEl.isContentEditable);

    // 1. Mobile floating window / pop-up view (both dimensions noticeably shrunk)
    if (winShort < screenShort * 0.82 && winLong < screenLong * 0.82) {
      return {
        signalType: "AI_SIDEBAR_OR_SPLIT_SCREEN",
        summary:
          "Jendela mengambang (floating window / pop-up view) terdeteksi pada perangkat mobile",
        evidence: `outer=${outerWidth}x${outerHeight},avail=${availWidth}x${availHeight}`,
        severity: "HIGH",
        detectedAt: Date.now(),
      };
    }

    // 2. Mobile split-screen (Android layar belah shrinks outer long axis below 70%;
    // use stricter 52% threshold when an input/textarea is focused to avoid keyboard false alarms)
    const splitThreshold = isEditableFocused ? 0.52 : 0.7;
    if (winLong < screenLong * splitThreshold) {
      return {
        signalType: "AI_SIDEBAR_OR_SPLIT_SCREEN",
        summary:
          "Tampilan layar belah (split-screen) terdeteksi pada perangkat mobile",
        evidence: `outer=${outerWidth}x${outerHeight},avail=${availWidth}x${availHeight},ratio=${(winLong / screenLong).toFixed(2)}`,
        severity: "HIGH",
        detectedAt: Date.now(),
      };
    }

    return null;
  }

  // B. Desktop side-panel & split-screen checks (>= 1024px)
  // 1. Wide browser sidebar/side-panel (e.g. Chrome Ask Gemini Side Panel / Sider / Monica / DevTools)
  const sidebarWidth = outerWidth - innerWidth;
  if (sidebarWidth >= 280) {
    return {
      signalType: "AI_SIDEBAR_OR_SPLIT_SCREEN",
      summary: `Panel samping browser / Ask Gemini / sidebar AI terdeteksi (lebar panel ${sidebarWidth}px)`,
      evidence: `outerWidth=${outerWidth},innerWidth=${innerWidth},sidebar=${sidebarWidth}`,
      severity: "MEDIUM",
      detectedAt: Date.now(),
    };
  }

  // 2. Split-screen window (exam window shrunk below 70% of desktop width)
  if (outerWidth < availWidth * 0.7) {
    return {
      signalType: "AI_SIDEBAR_OR_SPLIT_SCREEN",
      summary:
        "Tampilan layar terbagi (split-screen) terdeteksi selama ujian berlangsung (indikasi jendela ChatGPT/Gemini berdampingan)",
      evidence: `outerWidth=${outerWidth},availWidth=${availWidth}`,
      severity: "MEDIUM",
      detectedAt: Date.now(),
    };
  }

  return null;
}

/**
 * Attaches live AI detection observers & listeners for an active exam session.
 * Returns a cleanup unbind function.
 */
export function attachAiUsageDetectors(options: AiDetectorOptions): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }

  const {
    onDetect,
    enableSidePanelCheck = true,
    scanIntervalMs = 8000,
  } = options;

  // 1. Initial scan for active AI extensions / automation
  const initialFindings = scanDocumentForAiExtensions(document, window);
  for (const finding of initialFindings) {
    onDetect(finding);
  }

  // 2. Throttled MutationObserver to catch AI extensions injected dynamically after exam load
  let mutationTimeout: ReturnType<typeof setTimeout> | null = null;
  const observer = new MutationObserver(() => {
    if (mutationTimeout) return;
    mutationTimeout = setTimeout(() => {
      mutationTimeout = null;
      const findings = scanDocumentForAiExtensions(document, window);
      for (const finding of findings) {
        onDetect(finding);
      }
    }, 600);
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: false,
  });
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: false,
    });
  }

  // 3. Intercept AI sidebar / capture keyboard shortcuts
  const handleKeyDown = (e: KeyboardEvent) => {
    const check = isAiAssistantShortcut(e);
    if (check.blocked) {
      e.preventDefault();
      e.stopPropagation();
      onDetect({
        signalType: "AI_SHORTCUT",
        summary: check.label || "Shortcut asisten AI diblokir",
        evidence: `key=${e.key},ctrl=${e.ctrlKey},alt=${e.altKey},shift=${e.shiftKey},meta=${e.metaKey}`,
        severity: "HIGH",
        detectedAt: Date.now(),
      });
    }
  };

  // 4. Detect paste / drop attempts into answer inputs (including ChatGPT / Gemini clipboard HTML signatures)
  const handlePaste = (e: ClipboardEvent) => {
    const pastedText = e.clipboardData?.getData("text/plain") || "";
    const pastedHtml = e.clipboardData?.getData("text/html") || "";
    e.preventDefault();

    const htmlSourceFinding = analyzeClipboardHtmlForAiSource(pastedHtml);
    if (htmlSourceFinding) {
      onDetect(htmlSourceFinding);
      return;
    }

    const textAnalysis = analyzeTextForAiSignals(
      pastedText,
      pastedText.length,
      0,
    );
    onDetect(
      textAnalysis ?? {
        signalType: "AI_PASTE_OR_INJECTION",
        summary:
          pastedText.length > 0
            ? `Percobaan menempelkan jawaban (${pastedText.length} karakter) terdeteksi`
            : "Percobaan menempelkan (paste) teks ke ujian diblokir",
        evidence: `pasteLength=${pastedText.length}`,
        severity: "HIGH",
        detectedAt: Date.now(),
      },
    );
  };

  const handleBeforeInput = (e: Event) => {
    const inputEvt = e as InputEvent;
    if (
      inputEvt.inputType === "insertFromPaste" ||
      inputEvt.inputType === "insertFromDrop"
    ) {
      e.preventDefault();
      const dataLen = inputEvt.data?.length ?? 0;
      onDetect({
        signalType: "AI_PASTE_OR_INJECTION",
        summary: `Percobaan sisipan teks eksternal (${inputEvt.inputType}) diblokir`,
        evidence: `inputType=${inputEvt.inputType},length=${dataLen}`,
        severity: "HIGH",
        detectedAt: Date.now(),
      });
    }
  };

  // 5. Window resize / side-panel detection
  const handleResize = () => {
    if (!enableSidePanelCheck) return;
    const finding = checkWindowSidePanelOrSplitScreen(window);
    if (finding) {
      onDetect(finding);
    }
  };

  // 6. Periodic lightweight sweep
  const intervalId = setInterval(() => {
    const findings = scanDocumentForAiExtensions(document, window);
    for (const finding of findings) {
      onDetect(finding);
    }
    if (enableSidePanelCheck) {
      const sidePanel = checkWindowSidePanelOrSplitScreen(window);
      if (sidePanel) {
        onDetect(sidePanel);
      }
    }
  }, scanIntervalMs);

  window.addEventListener("keydown", handleKeyDown, true);
  document.addEventListener("paste", handlePaste, true);
  document.addEventListener("beforeinput", handleBeforeInput, true);
  window.addEventListener("resize", handleResize);
  window.addEventListener("orientationchange", handleResize);

  return () => {
    observer.disconnect();
    if (mutationTimeout) {
      clearTimeout(mutationTimeout);
      mutationTimeout = null;
    }
    clearInterval(intervalId);
    window.removeEventListener("keydown", handleKeyDown, true);
    document.removeEventListener("paste", handlePaste, true);
    document.removeEventListener("beforeinput", handleBeforeInput, true);
    window.removeEventListener("resize", handleResize);
    window.removeEventListener("orientationchange", handleResize);
  };
}
