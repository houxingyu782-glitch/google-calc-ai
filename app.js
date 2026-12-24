(() => {
  'use strict';

  // Keep layout height equal to the visible area so the on-screen keyboard
  // (IME) shrinks the app instead of covering the chat composer.
  (function setupViewportHeight() {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const update = () => {
      if (Math.abs(vv.scale - 1) > 0.01) return; // pinch zoom, not a keyboard
      root.style.setProperty('--app-height', vv.height + 'px');
      window.scrollTo(0, 0);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('orientationchange', update);
    update();
  })();

  // ==================== CONSTANTS & KEYS ====================
  const STORAGE_KEYS = {
    SETTINGS: 'google_calc_ai_settings_v1',
    HISTORY: 'google_calc_ai_history_v1',
    MESSAGES: 'google_calc_ai_messages_v1',
    CONVERSATIONS: 'google_calc_ai_conversations_v1'
  };

  const PROVIDER_DEFAULTS = {
    gemini: {
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-helium',
      presets: ['gemini-helium', 'gemini-4-neon']
    },
    deepseek: {
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      presets: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner']
    },
    openai: {
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5-mini',
      presets: ['gpt-5-mini', 'gpt-5', 'gpt-4.1', 'gpt-4o-mini']
    },
    claude: {
      baseUrl: 'https://api.anthropic.com',
      model: 'claude-sonnet-5-6',
      presets: ['claude-opus-5-6', 'claude-sonnet-5-6']
    }
  };

  function createDefaultProviders() {
    return {
      gemini: { baseUrl: PROVIDER_DEFAULTS.gemini.baseUrl, apiKey: '', model: PROVIDER_DEFAULTS.gemini.model },
      deepseek: { baseUrl: PROVIDER_DEFAULTS.deepseek.baseUrl, apiKey: '', model: PROVIDER_DEFAULTS.deepseek.model },
      openai: { baseUrl: PROVIDER_DEFAULTS.openai.baseUrl, apiKey: '', model: PROVIDER_DEFAULTS.openai.model },
      claude: { baseUrl: PROVIDER_DEFAULTS.claude.baseUrl, apiKey: '', model: PROVIDER_DEFAULTS.claude.model }
    };
  }

  function cloneProviders(providersObj) {
    const base = createDefaultProviders();
    for (const key of Object.keys(base)) {
      if (providersObj && providersObj[key]) {
        base[key] = {
          baseUrl: typeof providersObj[key].baseUrl === 'string' ? providersObj[key].baseUrl : base[key].baseUrl,
          apiKey: typeof providersObj[key].apiKey === 'string' ? providersObj[key].apiKey : '',
          model: typeof providersObj[key].model === 'string' ? providersObj[key].model : base[key].model
        };
      }
    }
    return base;
  }

  const DEFAULT_SETTINGS = {
    provider: 'demo',
    providers: createDefaultProviders(),
    systemPrompt: '你是一个简洁、聪明、乐于助人的多模态 AI 助手。当用户上传图片时，请仔细观察图片细节并用中文清晰作答；数学公式请使用标准 LaTeX 语法（$...$ 或 $$...$$）。',
    theme: 'system',
    passcode: '1314',
    passcodeEnabled: true,
    iconEntryEnabled: true
  };

  const CONTEXT_LIMIT = 16;
  const TRUNCATED_NOTE = '\n\n（回答过长，已被截断）';

  const OP_DISPLAY = {
    '+': '+',
    '-': '−',
    '*': '×',
    '/': '÷'
  };

  // ==================== STATE ====================
  let settings = loadSettings();
  let settingsDraftProviders = null;
  let editingProvider = settings.provider || 'demo';
  let calcHistory = loadHistory();
  const savedConversations = loadConversations();
  let conversations = savedConversations.list;
  let currentConversationId = savedConversations.currentId;
  let chatMessages = conversations.find((c) => c.id === currentConversationId)?.messages || [];
  let pendingImages = [];
  let imagesProcessing = 0; // photos still being compressed; sending waits for them
  let chatPinned = true; // the reader is at the bottom of the chat
  let activeView = 'calc';
  let isStreaming = false;
  let currentAbortController = null;
  let toastTimer = null;
  let activeCameraStream = null;
  let cameraFacingMode = 'environment';

  const calc = {
    expr: '',
    justEvaluated: false,
    isError: false
  };

  // ==================== DOM REFERENCES ====================
  const $ = (id) => document.getElementById(id);

  const dom = {
    appShell: $('app-shell'),
    statusTime: $('status-time'),
    statusBatteryPct: $('status-battery-pct'),
    vivoBatteryFill: $('vivo-battery-fill'),
    calcView: $('calc-view'),
    chatView: $('chat-view'),
    calcReadout: $('calc-readout'),
    calcValue: $('calc-value'),
    calcCursor: $('calc-cursor'),
    calcPreview: $('calc-preview'),
    keypad: $('keypad'),
    sciPanel: $('sci-panel'),
    btnSciToggle: $('mode-switch'),
    btnSecretEntry: $('btn-secret-entry'),
    btnCalcFullscreen: $('btn-calc-fullscreen'),
    btnHistory: $('btn-history'),
    historySheet: $('history-sheet'),
    historyList: $('history-list'),
    btnClearHistory: $('btn-clear-history'),
    btnCloseHistory: $('btn-close-history'),
    m3Toast: $('m3-toast'),

    btnBackCalc: $('btn-back-calc'),
    modelBadge: $('model-badge'),
    modelBadgeText: $('model-badge-text'),
    btnNewChat: $('btn-new-chat'),
    btnSettings: $('btn-settings'),
    chatMessages: $('chat-messages'),
    contextHint: $('context-hint'),
    btnConversations: $('btn-conversations'),
    convoSheet: $('convo-sheet'),
    convoList: $('convo-list'),
    btnCloseConvos: $('btn-close-convos'),
    chatEmpty: $('chat-empty'),
    suggestionGrid: $('suggestion-grid'),
    dropOverlay: $('drop-overlay'),
    imagePreviewStrip: $('image-preview-strip'),
    cameraInput: $('camera-input'),
    imageInput: $('image-input'),
    btnTakePhoto: $('btn-take-photo'),
    btnUploadPhoto: $('btn-upload-photo'),
    chatInput: $('chat-input'),
    btnSend: $('btn-send'),

    cameraModal: $('camera-modal'),
    cameraVideo: $('camera-video'),
    btnCameraClose: $('btn-camera-close'),
    btnCameraNative: $('btn-camera-native'),
    btnCameraFlip: $('btn-camera-flip'),
    btnCameraShutter: $('btn-camera-shutter'),

    settingsSheet: $('settings-sheet'),
    btnCloseSettings: $('btn-close-settings'),
    settingProvider: $('setting-provider'),
    apiFields: $('api-fields'),
    settingBaseUrl: $('setting-base-url'),
    settingApiKey: $('setting-api-key'),
    btnToggleKey: $('btn-toggle-key'),
    settingModel: $('setting-model'),
    modelPresets: $('model-presets'),
    settingSystemPrompt: $('setting-system-prompt'),
    btnTestApi: $('btn-test-api'),
    testStatus: $('test-status'),
    settingTheme: $('setting-theme'),
    metaThemeColor: $('meta-theme-color'),
    settingPasscode: $('setting-passcode'),
    settingPasscodeEnabled: $('setting-passcode-enabled'),
    settingIconEnabled: $('setting-icon-enabled'),
    btnSaveSettings: $('btn-save-settings'),
    btnForceUpdate: $('btn-force-update'),

    lightbox: $('lightbox'),
    lightboxImg: $('lightbox-img'),
    btnCloseLightbox: $('btn-close-lightbox')
  };

  // ==================== STORAGE HELPERS ====================
  function loadSettings() {
    const defaults = { ...DEFAULT_SETTINGS, providers: createDefaultProviders() };
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const providers = cloneProviders(parsed.providers);
      const RETIRED_GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'];
      if (providers.gemini && RETIRED_GEMINI_MODELS.includes(providers.gemini.model)) {
        providers.gemini.model = PROVIDER_DEFAULTS.gemini.model;
      }
      return {
        ...defaults,
        provider: parsed.provider || defaults.provider,
        providers,
        systemPrompt: typeof parsed.systemPrompt === 'string' ? parsed.systemPrompt : defaults.systemPrompt,
        theme: ['system', 'light', 'dark'].includes(parsed.theme) ? parsed.theme : defaults.theme,
        passcode: typeof parsed.passcode === 'string' ? parsed.passcode : defaults.passcode,
        passcodeEnabled: typeof parsed.passcodeEnabled === 'boolean' ? parsed.passcodeEnabled : defaults.passcodeEnabled,
        iconEntryEnabled: typeof parsed.iconEntryEnabled === 'boolean' ? parsed.iconEntryEnabled : defaults.iconEntryEnabled
      };
    } catch {
      return defaults;
    }
  }

  function getProviderConfig(provider) {
    const defaults = PROVIDER_DEFAULTS[provider] || { baseUrl: '', model: '' };
    const saved = settings.providers?.[provider] || {};
    return {
      baseUrl: (saved.baseUrl || defaults.baseUrl || '').trim(),
      apiKey: (saved.apiKey || '').trim(),
      model: (saved.model || defaults.model || '').trim()
    };
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.HISTORY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(calcHistory.slice(0, 50)));
    } catch {
      // Ignore
    }
  }

  function newConversationId() {
    return `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function conversationTitle(messages) {
    const first = messages.find((m) => m.role === 'user');
    return (first?.text || '').replace(/\s+/g, ' ').slice(0, 30) || '图片对话';
  }

  // base64 is not stored (it duplicates dataUrl), so rebuild it after loading
  function restoreImageData(messages) {
    for (const msg of messages) {
      // The app was closed mid-reply: don't show typing dots forever
      if (msg.pending) {
        msg.pending = false;
        if (!msg.text) msg.text = '（已停止生成）';
      }
      for (const img of msg.images || []) {
        if (img.dataUrl && !img.base64) img.base64 = img.dataUrl.split(',')[1] || '';
      }
    }
    return messages;
  }

  function loadConversations() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CONVERSATIONS);
      if (raw) {
        const parsed = JSON.parse(raw);
        const list = (parsed.list || []).filter((c) => c && Array.isArray(c.messages));
        list.forEach((c) => restoreImageData(c.messages));
        return { currentId: parsed.currentId || newConversationId(), list };
      }
      // First run after upgrading: keep the old single chat as the first conversation
      const old = JSON.parse(localStorage.getItem(STORAGE_KEYS.MESSAGES) || '[]');
      const id = newConversationId();
      if (Array.isArray(old) && old.length) {
        restoreImageData(old);
        return { currentId: id, list: [{ id, title: conversationTitle(old), updatedAt: Date.now(), messages: old }] };
      }
      return { currentId: id, list: [] };
    } catch {
      return { currentId: newConversationId(), list: [] };
    }
  }

  function withoutImageData(messages) {
    return messages.map((msg) => {
      if (!msg.images || !msg.images.length) return msg;
      return {
        ...msg,
        images: msg.images.map(({ id, name, mimeType, width, height }) => ({ id, name, mimeType, width, height, expired: true }))
      };
    });
  }

  function writeConversations(list) {
    try {
      localStorage.setItem(
        STORAGE_KEYS.CONVERSATIONS,
        JSON.stringify({ currentId: currentConversationId, list }, (key, value) => (key === 'base64' ? undefined : value))
      );
      localStorage.removeItem(STORAGE_KEYS.MESSAGES);
      return true;
    } catch {
      return false;
    }
  }

  // When storage is full, give up photos of other chats first, then older photos
  // of the current chat, and only then the oldest conversations.
  function persistConversations() {
    if (writeConversations(conversations)) return;
    let list = conversations.map((c) =>
      c.id === currentConversationId ? c : { ...c, messages: withoutImageData(c.messages) }
    );
    if (writeConversations(list)) return;
    list = list.map((c) =>
      c.id !== currentConversationId
        ? c
        : { ...c, messages: [...withoutImageData(c.messages.slice(0, -4)), ...c.messages.slice(-4)] }
    );
    while (!writeConversations(list)) {
      const others = list.filter((c) => c.id !== currentConversationId);
      if (!others.length) return;
      const oldest = others.reduce((x, y) => (x.updatedAt <= y.updatedAt ? x : y));
      list = list.filter((c) => c !== oldest);
    }
  }

  function saveMessages() {
    if (chatMessages.length) {
      let convo = conversations.find((c) => c.id === currentConversationId);
      if (!convo) {
        convo = { id: currentConversationId };
        conversations.push(convo);
      }
      convo.messages = chatMessages;
      convo.title = conversationTitle(chatMessages);
      convo.updatedAt = Date.now();
    }
    persistConversations();
  }

  // ==================== CONVERSATIONS ====================
  function showConversation(id, messages) {
    if (isStreaming && currentAbortController) currentAbortController.abort();
    currentConversationId = id;
    chatMessages = messages;
    persistConversations();
    renderAllMessages();
    updateSendButtonState();
  }

  function startNewConversation() {
    if (!chatMessages.length) {
      showToast('已经是新对话');
      return;
    }
    showConversation(newConversationId(), []);
    showToast('已新建对话，旧对话在列表里');
  }

  function renderConversationList() {
    if (!conversations.length) {
      dom.convoList.innerHTML = '<div class="history-empty">暂无保存的对话</div>';
      return;
    }
    dom.convoList.innerHTML = [...conversations]
      .sort((x, y) => y.updatedAt - x.updatedAt)
      .map((c) => {
        const time = new Date(c.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        return (
          `<div class="convo-row${c.id === currentConversationId ? ' current' : ''}" data-id="${escapeHtml(c.id)}">` +
          `<button type="button" class="convo-open">` +
          `<span class="convo-title">${escapeHtml(c.title)}</span>` +
          `<span class="convo-meta">${escapeHtml(time)} · ${c.messages.length} 条</span>` +
          `</button>` +
          `<button type="button" class="text-btn danger convo-delete">删除</button>` +
          `</div>`
        );
      })
      .join('');
  }

  function openConversationSheet() {
    renderConversationList();
    dom.convoSheet.classList.add('open');
    pushOverlayEntry();
    dom.convoSheet.removeAttribute('aria-hidden');
  }

  function closeConversationSheet() {
    dropOverlayEntry(dom.convoSheet);
    dom.convoSheet.classList.remove('open');
    dom.convoSheet.setAttribute('aria-hidden', 'true');
  }

  function handleConversationClick(e) {
    const row = e.target.closest('.convo-row');
    if (!row) return;
    const convo = conversations.find((c) => c.id === row.dataset.id);
    if (!convo) return;

    const deleteBtn = e.target.closest('.convo-delete');
    if (!deleteBtn) {
      if (convo.id !== currentConversationId) showConversation(convo.id, convo.messages);
      closeConversationSheet();
      return;
    }
    // Two taps to delete, without a native dialog (which would leave fullscreen)
    if (!deleteBtn.dataset.armed) {
      deleteBtn.dataset.armed = '1';
      deleteBtn.textContent = '确认删除';
      return;
    }
    conversations = conversations.filter((c) => c !== convo);
    if (convo.id === currentConversationId) showConversation(newConversationId(), []);
    else persistConversations();
    renderConversationList();
  }

  function updateContextHint() {
    const sent = chatMessages.slice(-CONTEXT_LIMIT).filter((m) => !m.error).length;
    const older = chatMessages.length - CONTEXT_LIMIT;
    dom.contextHint.hidden = !chatMessages.length;
    dom.contextHint.textContent =
      `上下文 ${sent}/${CONTEXT_LIMIT} 条` + (older > 0 ? `（更早的 ${older} 条不再发送）` : '');
  }

  // ==================== STATUS BAR, BATTERY & FULLSCREEN ====================
  function updateClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    dom.statusTime.textContent = `${hh}:${mm}`;
  }

  function initBatteryStatus() {
    if (typeof navigator.getBattery !== 'function') return;
    navigator.getBattery().then((battery) => {
      const renderBat = () => {
        const pct = Math.max(1, Math.min(100, Math.round((battery.level ?? 0.74) * 100)));
        dom.statusBatteryPct.textContent = String(pct);
        if (dom.vivoBatteryFill) {
          dom.vivoBatteryFill.style.width = `${pct}%`;
        }
      };
      renderBat();
      battery.addEventListener('levelchange', renderBat);
    }).catch(() => {});
  }

  function applyTheme(themeMode) {
    const mode = ['system', 'light', 'dark'].includes(themeMode) ? themeMode : 'system';
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
    document.documentElement.dataset.theme = resolved;
    if (dom.metaThemeColor) {
      dom.metaThemeColor.setAttribute('content', resolved === 'dark' ? '#131318' : '#FCF9FE');
    }
    const appleStatusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (appleStatusMeta) {
      appleStatusMeta.setAttribute('content', resolved === 'dark' ? 'black-translucent' : 'default');
    }
  }

  function syncFullscreenState() {
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    document.documentElement.classList.toggle('in-fullscreen', isFs);
  }

  function toggleBrowserFullscreen() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (!fsEl) {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        Promise.resolve(req.call(el, { navigationUI: 'hide' })).catch(() => {
          showToast('请点击浏览器菜单「添加到主屏幕」开启全屏');
        });
      } else {
        showToast('请点击浏览器菜单「添加到主屏幕」开启全屏');
      }
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(() => {});
    }
  }

  // Browsers only allow entering fullscreen from a user gesture, so whenever the
  // app has dropped out of fullscreen, the next tap puts it back.
  function keepFullscreen(e) {
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    if (window.matchMedia?.('(display-mode: fullscreen)').matches) return;
    // Leave alone the fullscreen toggles (they act themselves) and controls that open a keyboard or native picker
    if (e.target.closest?.('#btn-calc-fullscreen, input, textarea, select, label')) return;
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return;
    try {
      Promise.resolve(req.call(el, { navigationUI: 'hide' })).catch(() => {});
    } catch {
      // Unsupported: stay windowed
    }
  }

  function showToast(text) {
    dom.m3Toast.textContent = text;
    dom.m3Toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.m3Toast.classList.remove('show');
    }, 2000);
  }

  // Short haptic tick for button presses (Android; silently ignored where unsupported)
  function haptic(ms = 12) {
    try {
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch {
      // Ignore
    }
  }

  // ==================== VIEW SWITCHING ====================
  function openChatView() {
    activeView = 'chat';
    // Add a history entry so the system back gesture returns to the calculator
    if (!history.state?.chat) history.pushState({ chat: true }, '');
    dom.appShell.classList.add('chat-mode');
    dom.calcView.classList.remove('view-active');
    dom.calcView.setAttribute('aria-hidden', 'true');
    dom.chatView.classList.add('view-active');
    dom.chatView.removeAttribute('aria-hidden');
    document.title = 'AI 助手';
    closeHistorySheet();
    updateModelBadge();
    setTimeout(() => {
      if (window.innerWidth >= 520) dom.chatInput.focus();
    }, 220);
  }

  function openCalcView() {
    activeView = 'calc';
    dom.appShell.classList.remove('chat-mode');
    dom.chatView.classList.remove('view-active');
    dom.chatView.setAttribute('aria-hidden', 'true');
    dom.calcView.classList.add('view-active');
    dom.calcView.removeAttribute('aria-hidden');
    closeSettingsSheet();
    closeConversationSheet();
    closeInAppCamera();
    closeLightbox();
    document.title = '计算器';
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (history.state?.chat) history.back();
  }

  // Each overlay gets its own history entry, so the back gesture closes just it.
  // (Re-adding an entry from inside popstate doesn't work: Chrome skips entries
  // created without a tap, and the next back gesture would leave the app.)
  function pushOverlayEntry() {
    if (!history.state?.overlay) history.pushState({ chat: activeView === 'chat', overlay: true }, '');
  }

  function dropOverlayEntry(el) {
    if (el.classList.contains('open') && history.state?.overlay) history.back();
  }

  // Closes the topmost overlay; returns false when none is open
  function closeTopOverlay() {
    const overlays = [
      [dom.cameraModal, closeInAppCamera],
      [dom.lightbox, closeLightbox],
      [dom.settingsSheet, closeSettingsSheet],
      [dom.convoSheet, closeConversationSheet],
      [dom.historySheet, closeHistorySheet]
    ];
    for (const [el, close] of overlays) {
      if (el.classList.contains('open')) {
        close();
        return true;
      }
    }
    return false;
  }

  // Back gesture / button, plus an in-page swipe inward from either screen edge
  function bindBackNavigation() {
    if (history.state) history.replaceState(null, '');

    window.addEventListener('popstate', () => {
      if (closeTopOverlay()) return;
      if (activeView === 'chat' && !history.state?.chat) openCalcView();
    });

    const EDGE_ZONE = 60;
    const MIN_DISTANCE = 50;
    let start = null;
    dom.chatView.addEventListener('touchstart', (e) => {
      start = null;
      if (e.touches.length !== 1 || e.target.closest('pre, .math-block, .table-wrap, textarea, input, .sheet-backdrop')) return;
      const { clientX: x, clientY: y } = e.touches[0];
      const fromRight = x >= window.innerWidth - EDGE_ZONE;
      if (fromRight || x <= EDGE_ZONE) start = { x, y, dir: fromRight ? -1 : 1 };
    }, { passive: true });
    dom.chatView.addEventListener('touchmove', (e) => {
      if (!start || activeView !== 'chat') return;
      const dx = (e.touches[0].clientX - start.x) * start.dir;
      const dy = Math.abs(e.touches[0].clientY - start.y);
      if (dx >= MIN_DISTANCE && dx > dy * 1.5) {
        start = null;
        haptic();
        openCalcView();
      }
    }, { passive: true });
  }

  // ==================== SAFE GOOGLE CALCULATOR EXPRESSION ENGINE ====================
  function roundPrecision(num) {
    if (!Number.isFinite(num) || Number.isSafeInteger(num)) return Object.is(num, -0) ? 0 : num;
    const rounded = Number(num.toPrecision(12));
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  function formatNumberResult(num) {
    if (!Number.isFinite(num)) return '格式错误';
    const clean = roundPrecision(num);
    const str = resultString(clean);
    if (str.includes('e') || str.includes('E')) return str;
    const isNeg = str.startsWith('-');
    const unsigned = isNeg ? str.slice(1) : str;
    const parts = unsigned.split('.');
    const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const prefix = isNeg ? '−' : '';
    return parts.length > 1 ? `${prefix}${intPart}.${parts[1]}` : `${prefix}${intPart}`;
  }

  function formatRawResult(num) {
    const clean = roundPrecision(num);
    return resultString(clean).replace('-', '−');
  }

  // Beyond exact integer range use 1.23e+17 rather than padding with made-up zeros
  function resultString(num) {
    return Math.abs(num) > Number.MAX_SAFE_INTEGER ? num.toExponential() : String(num);
  }

  // Sine in degrees, exact at multiples of 90° (sin 180 = 0, not 1.2e-16)
  function sinDeg(deg) {
    const d = ((deg % 360) + 360) % 360;
    if (d % 180 === 0) return 0;
    if (d === 90) return 1;
    if (d === 270) return -1;
    return Math.sin((d * Math.PI) / 180);
  }

  function factorial(n) {
    if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
    let res = 1;
    for (let i = 2; i <= n; i++) res *= i;
    return res;
  }

  // Strict recursive-descent math parser (zero eval)
  function evaluateMathExpression(rawExpr) {
    if (!rawExpr || !rawExpr.trim()) return null;

    // Auto-close unmatched left parentheses for live preview
    let expr = rawExpr.trim();
    const openCount = (expr.match(/\(/g) || []).length;
    const closeCount = (expr.match(/\)/g) || []).length;
    if (openCount > closeCount) {
      expr += ')'.repeat(openCount - closeCount);
    }

    // Tokenize
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
      const ch = expr[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/[0-9.]/.test(ch)) {
        let numStr = '';
        let dots = 0;
        while (i < expr.length && /[0-9.]/.test(expr[i])) {
          if (expr[i] === '.') dots++;
          numStr += expr[i++];
        }
        // Scientific notation produced by large/small results (e.g. 1e+21, 1e−7)
        const expMatch = /^e([+\-−]?\d+)/.exec(expr.slice(i));
        if (expMatch) {
          numStr += 'e' + expMatch[1].replace('−', '-');
          i += expMatch[0].length;
        }
        if (dots > 1 || numStr === '.') return NaN;
        tokens.push({ type: 'num', value: parseFloat(numStr) });
        continue;
      }
      if (ch === 'π') {
        tokens.push({ type: 'num', value: Math.PI });
        i++;
        continue;
      }
      if (ch === '√') {
        tokens.push({ type: 'func', value: 'sqrt' });
        i++;
        continue;
      }
      if (/[a-z]/i.test(ch)) {
        let word = '';
        while (i < expr.length && /[a-z]/i.test(expr[i])) word += expr[i++];
        const fn = word.toLowerCase();
        if (['sin', 'cos', 'tan', 'ln', 'log', 'sqrt'].includes(fn)) {
          tokens.push({ type: 'func', value: fn });
          continue;
        }
        return NaN;
      }
      if (ch === '+' || ch === '−' || ch === '-' || ch === '×' || ch === '*' || ch === '÷' || ch === '/' || ch === '^' || ch === '%' || ch === '!' || ch === '(' || ch === ')') {
        const normalized = ch === '−' ? '-' : ch === '×' ? '*' : ch === '÷' ? '/' : ch;
        tokens.push({ type: 'op', value: normalized });
        i++;
        continue;
      }
      return NaN;
    }

    if (!tokens.length) return null;

    // Insert implicit multiplication (e.g. 2π, 2(3), )(, 2sin(30), 2√(9), 5!2)
    const expanded = [];
    for (let t = 0; t < tokens.length; t++) {
      const cur = tokens[t];
      if (expanded.length > 0) {
        const prev = expanded[expanded.length - 1];
        const prevIsValue = prev.type === 'num' || (prev.type === 'op' && (prev.value === ')' || prev.value === '%' || prev.value === '!'));
        const curStartsValue = cur.type === 'num' || cur.type === 'func' || (cur.type === 'op' && cur.value === '(');
        if (prevIsValue && curStartsValue) {
          expanded.push({ type: 'op', value: '*' });
        }
      }
      expanded.push(cur);
    }

    let pos = 0;
    const peek = () => expanded[pos];
    const consume = () => expanded[pos++];

    function parseAddSub() {
      let left = parseMulDiv();
      while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const start = pos;
        let right = parseMulDiv();
        // 100+10% means "add 10% of 100", as on real calculators
        if (isLonePercent(start, pos)) right *= left;
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    // True when the term is just "<value>%", with no × ÷ ^ of its own
    function isLonePercent(start, end) {
      if (expanded[end - 1]?.value !== '%') return false;
      let depth = 0;
      for (let t = start; t < end; t++) {
        const { type, value } = expanded[t];
        if (type !== 'op') continue;
        if (value === '(') depth++;
        else if (value === ')') depth--;
        else if (depth === 0 && (value === '*' || value === '/' || value === '^')) return false;
      }
      return true;
    }

    function parseMulDiv() {
      let left = parseUnary();
      while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parseUnary();
        if (op === '/' && right === 0) return NaN;
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }

    // Unary minus binds looser than ^, so -2^2 = -4 (matches common calculators)
    function parseUnary() {
      if (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const val = parseUnary();
        return op === '-' ? -val : val;
      }
      return parsePower();
    }

    function parsePower() {
      let base = parsePostfix();
      if (peek() && peek().type === 'op' && peek().value === '^') {
        consume();
        const exp = parseUnary();
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parsePostfix() {
      let val = parsePrimary();
      while (peek() && peek().type === 'op' && (peek().value === '%' || peek().value === '!')) {
        const op = consume().value;
        if (op === '%') val = val / 100;
        else if (op === '!') val = factorial(val);
      }
      return val;
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) return NaN;

      if (tok.type === 'num') {
        consume();
        return tok.value;
      }

      if (tok.type === 'func') {
        const fn = consume().value;
        let arg;
        if (peek() && peek().type === 'op' && peek().value === '(') {
          consume();
          arg = parseAddSub();
          if (!peek() || peek().value !== ')') return NaN;
          consume();
        } else {
          arg = parseUnary();
        }
        if (fn === 'sqrt') return arg < 0 ? NaN : Math.sqrt(arg);
        if (fn === 'sin') return sinDeg(arg);
        if (fn === 'cos') return sinDeg(arg + 90);
        if (fn === 'tan') {
          const cos = sinDeg(arg + 90);
          return cos === 0 ? NaN : sinDeg(arg) / cos;
        }
        if (fn === 'ln') return arg <= 0 ? NaN : Math.log(arg);
        if (fn === 'log') return arg <= 0 ? NaN : Math.log10(arg);
        return NaN;
      }

      if (tok.type === 'op' && tok.value === '(') {
        consume();
        const val = parseAddSub();
        if (!peek() || peek().value !== ')') return NaN;
        consume();
        return val;
      }

      return NaN;
    }

    const result = parseAddSub();
    if (pos !== expanded.length) return NaN;
    return result;
  }

  function adjustDisplayFontSize(text) {
    const len = text.length;
    let size = '';
    if (len >= 15) size = '30px';
    else if (len >= 12) size = '36px';
    else if (len >= 9) size = '44px';
    dom.calcValue.style.fontSize = size;
  }

  function renderCalculator() {
    if (calc.isError) {
      dom.calcValue.textContent = '格式错误';
      dom.calcPreview.textContent = '';
      dom.calcCursor.classList.add('hidden');
      adjustDisplayFontSize('格式错误');
      return;
    }

    const shown = calc.expr;
    dom.calcValue.textContent = shown;
    dom.calcCursor.classList.toggle('hidden', calc.justEvaluated);
    adjustDisplayFontSize(shown || '0');
    dom.calcValue.scrollLeft = dom.calcValue.scrollWidth;

    // Live preview (shown when expression has an operator/function and is not just a plain number)
    const hasComputation = /[+−×÷^%!√πa-z(]/i.test(calc.expr);
    if (!calc.justEvaluated && hasComputation) {
      const val = evaluateMathExpression(calc.expr);
      if (val !== null && Number.isFinite(val)) {
        dom.calcPreview.textContent = formatNumberResult(val);
      } else {
        dom.calcPreview.textContent = '';
      }
    } else {
      dom.calcPreview.textContent = '';
    }
  }

  function resetCalculatorAll() {
    calc.expr = '';
    calc.justEvaluated = false;
    calc.isError = false;
    renderCalculator();
  }

  function inputDigit(d) {
    if (calc.isError || calc.justEvaluated) {
      calc.expr = d;
      calc.isError = false;
      calc.justEvaluated = false;
    } else if (calc.expr === '0' && !(settings.passcodeEnabled && settings.passcode.startsWith(`0${d}`))) {
      // A leading zero is normally replaced, but must survive when the passcode starts with it
      calc.expr = d;
    } else {
      calc.expr += d;
    }
    renderCalculator();
  }

  function inputDecimal() {
    if (calc.isError || calc.justEvaluated) {
      calc.expr = '0.';
      calc.isError = false;
      calc.justEvaluated = false;
      renderCalculator();
      return;
    }
    const lastSeg = calc.expr.split(/[+−×÷^()%!√π]/).pop() || '';
    if (lastSeg.includes('.')) return;
    calc.expr += lastSeg === '' ? '0.' : '.';
    renderCalculator();
  }

  function inputOperator(opKey) {
    const sym = OP_DISPLAY[opKey] || opKey;
    if (calc.isError) {
      resetCalculatorAll();
      return;
    }
    calc.justEvaluated = false;
    if (!calc.expr) {
      if (sym === '−') calc.expr = '−';
      renderCalculator();
      return;
    }
    if (sym === '−') {
      // Minus may follow ×, ÷, ^ or ( as a sign: 5×−3
      calc.expr = calc.expr.replace(/[+−]$/, '') + sym;
    } else {
      const base = calc.expr.replace(/[+−×÷^]+$/, '');
      if (base && !base.endsWith('(')) calc.expr = base + sym;
    }
    renderCalculator();
  }

  function inputParen() {
    if (calc.isError) resetCalculatorAll();
    if (calc.justEvaluated) {
      calc.expr = '(';
      calc.justEvaluated = false;
      renderCalculator();
      return;
    }
    const opens = (calc.expr.match(/\(/g) || []).length;
    const closes = (calc.expr.match(/\)/g) || []).length;
    const last = calc.expr.slice(-1);
    if (opens > closes && /[0-9)%!π]/.test(last)) {
      calc.expr += ')';
    } else {
      calc.expr += '(';
    }
    renderCalculator();
  }

  function inputPercent() {
    if (calc.isError || !calc.expr) return;
    calc.justEvaluated = false;
    if (/[0-9)π!]$/.test(calc.expr)) {
      calc.expr += '%';
      renderCalculator();
    }
  }

  function inputSciToken(type) {
    if (calc.isError) resetCalculatorAll();
    if (calc.justEvaluated && (type === 'pi' || type === 'sqrt' || ['sin', 'cos', 'tan', 'ln', 'log'].includes(type))) {
      calc.expr = '';
      calc.justEvaluated = false;
    }
    calc.justEvaluated = false;
    if (type === 'sqrt') calc.expr += '√(';
    else if (type === 'pi') calc.expr += 'π';
    else if (type === 'pow') {
      inputOperator('^');
      return;
    } else if (type === 'fact') {
      if (/[0-9)π]$/.test(calc.expr)) calc.expr += '!';
    } else if (['sin', 'cos', 'tan', 'ln', 'log'].includes(type)) {
      calc.expr += `${type}(`;
    }
    renderCalculator();
  }

  function backspaceExpr() {
    if (calc.isError) {
      // Bring the expression back so a typo can be corrected without retyping it all
      calc.isError = false;
      renderCalculator();
      return;
    }
    if (calc.justEvaluated) {
      resetCalculatorAll();
      return;
    }
    // Remove multi-char function name cleanly (e.g., "sin(")
    const fnMatch = calc.expr.match(/(sin|cos|tan|ln|log|√)\($/);
    if (fnMatch) {
      calc.expr = calc.expr.slice(0, -fnMatch[0].length);
    } else {
      calc.expr = calc.expr.slice(0, -1);
    }
    renderCalculator();
  }

  function recordHistory(expression, result) {
    calcHistory.unshift({ expression, result, ts: Date.now() });
    if (calcHistory.length > 50) calcHistory.length = 50;
    saveHistory();
  }

  function evaluateEquals() {
    if (calc.isError) {
      resetCalculatorAll();
      return;
    }
    if (!calc.expr) return;

    // Secret passcode unlock check (e.g. typing 1314 then =)
    if (
      settings.passcodeEnabled &&
      settings.passcode &&
      !calc.justEvaluated &&
      calc.expr === settings.passcode
    ) {
      resetCalculatorAll();
      openChatView();
      return;
    }

    const val = evaluateMathExpression(calc.expr);
    if (val === null || !Number.isFinite(val)) {
      calc.isError = true;
      renderCalculator();
      return;
    }

    const formattedPretty = formatNumberResult(val);
    if (/[+−×÷^%!√πa-z(]/i.test(calc.expr)) {
      recordHistory(calc.expr, formattedPretty);
    }
    calc.expr = formatRawResult(val);
    calc.justEvaluated = true;
    renderCalculator();
  }

  // ==================== HISTORY SHEET ====================
  function renderHistoryList() {
    if (!calcHistory.length) {
      dom.historyList.innerHTML = '<div class="history-empty">暂无计算记录</div>';
      return;
    }
    dom.historyList.innerHTML = calcHistory
      .map(
        (item, idx) =>
          `<button type="button" class="history-item" data-index="${idx}">` +
          `<span class="history-expr">${escapeHtml(item.expression)}</span>` +
          `<span class="history-res">${escapeHtml(item.result)}</span>` +
          `</button>`
      )
      .join('');
  }

  function openHistorySheet() {
    renderHistoryList();
    dom.historySheet.classList.add('open');
    pushOverlayEntry();
    dom.historySheet.removeAttribute('aria-hidden');
  }

  function closeHistorySheet() {
    dropOverlayEntry(dom.historySheet);
    dom.historySheet.classList.remove('open');
    dom.historySheet.setAttribute('aria-hidden', 'true');
  }

  // ==================== IMAGE PROCESSING ====================
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('无法解码该图片格式'));
        img.onload = () => {
          const maxDim = 1400;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          const keepPng = file.type === 'image/png' && file.size < 300 * 1024;
          if (!keepPng) {
            // JPEG has no transparency; without this, transparent areas turn black
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
          }
          ctx.drawImage(img, 0, 0, width, height);

          const mimeType = keepPng ? 'image/png' : 'image/jpeg';
          const dataUrl = keepPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.82);
          const base64 = dataUrl.split(',')[1] || '';
          const sizeKB = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));

          resolve({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name || 'photo.jpg',
            mimeType,
            dataUrl,
            base64,
            width,
            height,
            sizeKB
          });
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  async function addImageFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;

    const remaining = 4 - pendingImages.length;
    if (remaining <= 0) {
      showToast('单条消息最多上传 4 张图片');
      return;
    }
    const toProcess = files.slice(0, remaining);
    if (files.length > remaining) showToast('单条消息最多 4 张，多余的图片未添加');
    imagesProcessing += 1;
    updateSendButtonState();
    for (const file of toProcess) {
      try {
        const compressed = await compressImageFile(file);
        pendingImages.push(compressed);
      } catch {
        showToast(`无法读取图片：${file.name || '未知文件'}`);
      }
    }
    imagesProcessing -= 1;
    renderPendingImages();
    updateSendButtonState();
  }

  function renderPendingImages() {
    if (!pendingImages.length) {
      dom.imagePreviewStrip.hidden = true;
      dom.imagePreviewStrip.innerHTML = '';
      return;
    }
    dom.imagePreviewStrip.hidden = false;
    dom.imagePreviewStrip.innerHTML = pendingImages
      .map(
        (img) =>
          `<div class="preview-item">` +
          `<img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" />` +
          `<button type="button" class="preview-remove" data-remove-id="${img.id}" aria-label="移除图片">×</button>` +
          `</div>`
      )
      .join('');
  }

  // ==================== SAFE MARKDOWN & LATEX RENDERER ====================
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // KaTeX comes from a CDN. Loading it in the background keeps a slow or blocked
  // CDN from delaying the calculator; formulas re-render once it arrives.
  function loadKatex() {
    const base = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min';
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.crossOrigin = 'anonymous';
    css.href = `${base}.css`;
    const js = document.createElement('script');
    js.crossOrigin = 'anonymous';
    js.src = `${base}.js`;
    js.onload = () => { if (!isStreaming) renderAllMessages(); };
    document.head.append(css, js);
  }

  function renderKatexMath(tex, displayMode) {
    const cleanTex = String(tex || '').trim();
    if (typeof window.katex !== 'undefined' && typeof window.katex.renderToString === 'function') {
      try {
        const rendered = window.katex.renderToString(cleanTex, {
          displayMode,
          throwOnError: false,
          strict: false,
          trust: false
        });
        return displayMode
          ? `<div class="math-block">${rendered}</div>`
          : `<span class="math-inline">${rendered}</span>`;
      } catch {
        // Fall back
      }
    }
    return displayMode
      ? `<div class="math-block"><code>${escapeHtml(cleanTex)}</code></div>`
      : `<code>${escapeHtml(cleanTex)}</code>`;
  }

  function formatInlineMarkdown(escapedLine, inlineCodes, inlineMaths) {
    let out = escapedLine.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\*([^\s*](?:[^*]*[^\s*])?)\*/g, '<em>$1</em>');
    out = out.replace(/\\\$/g, '$');

    out = out.replace(/\u0001IC(\d+)\u0001/g, (_, idx) => inlineCodes[Number(idx)] || '');
    out = out.replace(/\u0002IM(\d+)\u0002/g, (_, idx) => inlineMaths[Number(idx)] || '');
    return out;
  }

  function renderMarkdown(markdownText) {
    if (!markdownText) return '';

    const codeBlocks = [];
    let source = String(markdownText);
    // Close a code fence that is still streaming in
    if ((source.match(/```/g) || []).length % 2) source += '\n```';
    let working = source.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const cleanLang = escapeHtml(lang || 'code');
      const cleanCode = escapeHtml(code.replace(/\n$/, ''));
      codeBlocks.push(
        `<div class="code-block">` +
        `<div class="code-header"><span>${cleanLang}</span><button type="button" class="copy-code-btn">复制</button></div>` +
        `<pre><code>${cleanCode}</code></pre>` +
        `</div>`
      );
      return `\n\u0000CB${idx}\u0000\n`;
    });

    const inlineCodes = [];
    working = working.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = inlineCodes.length;
      inlineCodes.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0001IC${idx}\u0001`;
    });

    const mathBlocks = [];
    working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
      const idx = mathBlocks.length;
      mathBlocks.push(renderKatexMath(tex, true));
      return `\n\u0000MB${idx}\u0000\n`;
    });
    working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => {
      const idx = mathBlocks.length;
      mathBlocks.push(renderKatexMath(tex, true));
      return `\n\u0000MB${idx}\u0000\n`;
    });

    const inlineMaths = [];
    working = working.replace(/\\\((.+?)\\\)/g, (_, tex) => {
      const idx = inlineMaths.length;
      inlineMaths.push(renderKatexMath(tex, false));
      return `\u0002IM${idx}\u0002`;
    });
    working = working.replace(/(^|[^\\])\$([^\s$](?:\\\$|[^$\n])*?[^\s$\\]|[^\s$\\])\$(?!\d)/g, (_, prefix, tex) => {
      const idx = inlineMaths.length;
      inlineMaths.push(renderKatexMath(tex.replace(/\\\$/g, '$'), false));
      return `${prefix}\u0002IM${idx}\u0002`;
    });

    const escaped = escapeHtml(working);
    const lines = escaped.split('\n');
    const html = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (inOl) { html.push('</ol>'); inOl = false; }
    };

    const splitRow = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

    for (let ln = 0; ln < lines.length; ln++) {
      const trimmed = lines[ln].trim();

      // Table: a row with pipes followed by a |---|---| line
      if (trimmed.includes('|') && /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test((lines[ln + 1] || '').trim()) && lines[ln + 1].includes('|')) {
        closeLists();
        const cells = (line, tag) =>
          `<tr>${splitRow(line).map((c) => `<${tag}>${formatInlineMarkdown(c, inlineCodes, inlineMaths)}</${tag}>`).join('')}</tr>`;
        let rows = '';
        const head = cells(trimmed, 'th');
        ln += 2;
        while (ln < lines.length && lines[ln].includes('|')) rows += cells(lines[ln++], 'td');
        ln--;
        html.push(`<div class="table-wrap"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>`);
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { closeLists(); html.push('<hr>'); continue; }

      const cbMatch = trimmed.match(/^\u0000CB(\d+)\u0000$/);
      if (cbMatch) { closeLists(); html.push(codeBlocks[Number(cbMatch[1])]); continue; }

      const mbMatch = trimmed.match(/^\u0000MB(\d+)\u0000$/);
      if (mbMatch) { closeLists(); html.push(mathBlocks[Number(mbMatch[1])]); continue; }

      if (!trimmed) { closeLists(); continue; }

      const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        closeLists();
        const level = headingMatch[1].length;
        html.push(`<h${level}>${formatInlineMarkdown(headingMatch[2], inlineCodes, inlineMaths)}</h${level}>`);
        continue;
      }

      if (trimmed.startsWith('&gt; ')) {
        closeLists();
        html.push(`<blockquote>${formatInlineMarkdown(trimmed.slice(5), inlineCodes, inlineMaths)}</blockquote>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (inOl) { html.push('</ol>'); inOl = false; }
        if (!inUl) { html.push('<ul>'); inUl = true; }
        html.push(`<li>${formatInlineMarkdown(ulMatch[1], inlineCodes, inlineMaths)}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
      if (olMatch) {
        if (inUl) { html.push('</ul>'); inUl = false; }
        if (!inOl) { html.push(`<ol start="${Number(olMatch[1])}">`); inOl = true; }
        html.push(`<li>${formatInlineMarkdown(olMatch[2], inlineCodes, inlineMaths)}</li>`);
        continue;
      }

      closeLists();
      html.push(`<p>${formatInlineMarkdown(trimmed, inlineCodes, inlineMaths)}</p>`);
    }

    closeLists();
    return html.join('');
  }

  // ==================== CHAT RENDERING ====================
  function updateModelBadge() {
    if (settings.provider === 'demo') {
      dom.modelBadgeText.textContent = '演示模式';
      dom.modelBadge.classList.remove('connected');
      return;
    }
    const cfg = getProviderConfig(settings.provider);
    dom.modelBadgeText.textContent = cfg.model.replace(/^claude-/, '') || settings.provider;
    dom.modelBadge.classList.toggle('connected', Boolean(cfg.apiKey));
  }

  function updateSendButtonState() {
    updateContextHint();
    const sendIcon = dom.btnSend.querySelector('.icon-send');
    const stopIcon = dom.btnSend.querySelector('.icon-stop');

    if (isStreaming) {
      dom.btnSend.disabled = false;
      dom.btnSend.classList.add('streaming');
      dom.btnSend.setAttribute('aria-label', '停止生成');
      sendIcon.hidden = true;
      stopIcon.hidden = false;
    } else {
      const hasContent = dom.chatInput.value.trim().length > 0 || pendingImages.length > 0;
      dom.btnSend.disabled = !hasContent || imagesProcessing > 0;
      dom.btnSend.classList.remove('streaming');
      dom.btnSend.setAttribute('aria-label', '发送消息');
      sendIcon.hidden = false;
      stopIcon.hidden = true;
    }
  }

  function renderMessageContent(bubbleEl, msg) {
    let html = '';

    if (msg.images && msg.images.length) {
      html += '<div class="msg-images">';
      for (const img of msg.images) {
        if (img.dataUrl) {
          html += `<img class="msg-img" src="${img.dataUrl}" alt="${escapeHtml(img.name || '图片')}" />`;
        } else {
          html += `<div class="msg-img-expired">📷 ${escapeHtml(img.name || '历史图片')}</div>`;
        }
      }
      html += '</div>';
    }

    if (msg.role === 'user') {
      if (msg.text) html += `<div>${escapeHtml(msg.text).replace(/\n/g, '<br>')}</div>`;
    } else {
      if (msg.pending && !msg.text) {
        html += '<div class="typing-dots"><span></span><span></span><span></span></div>';
      } else {
        // Keep any partial streamed text visible when an error interrupts the reply
        if (msg.text) html += `<div class="md-body">${renderMarkdown(msg.text)}</div>`;
        if (msg.error) html += `<div class="msg-error">${escapeHtml(msg.error)}</div>`;
      }
    }

    bubbleEl.innerHTML = html;
  }

  function appendMessageElement(msg) {
    const row = document.createElement('div');
    row.className = `msg-row ${msg.role}`;
    row.dataset.msgId = msg.id;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    renderMessageContent(bubble, msg);

    row.appendChild(bubble);
    dom.chatMessages.appendChild(row);
    return bubble;
  }

  function renderAllMessages() {
    const rows = dom.chatMessages.querySelectorAll('.msg-row');
    rows.forEach((r) => r.remove());

    if (!chatMessages.length) {
      dom.chatEmpty.hidden = false;
      return;
    }
    dom.chatEmpty.hidden = true;
    for (const msg of chatMessages) appendMessageElement(msg);
    scrollChatToBottom();
  }

  function isChatNearBottom() {
    const el = dom.chatMessages;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  function scrollChatToBottom() {
    chatPinned = true;
    dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
  }

  // ==================== AI CLIENT (DEMO / GEMINI / DEEPSEEK / OPENAI) ====================
  function buildOpenAICompatUrl(baseUrl, provider = 'openai') {
    const fallback = PROVIDER_DEFAULTS[provider]?.baseUrl || PROVIDER_DEFAULTS.openai.baseUrl;
    const clean = (baseUrl || fallback).trim().replace(/\/+$/, '');
    if (clean.endsWith('/chat/completions')) return clean;
    return `${clean}/chat/completions`;
  }

  async function streamDemoReply(userMsg, onToken, signal) {
    const imgCount = userMsg.images ? userMsg.images.length : 0;
    let reply = '';

    if (imgCount > 0) {
      const imgDesc = userMsg.images
        .map((img, i) => `${i + 1}. **${img.name}**（${img.width}×${img.height} px，约 ${img.sizeKB} KB）`)
        .join('\n');
      reply =
        `已收到你上传的 **${imgCount} 张照片**：\n${imgDesc}\n\n` +
        (userMsg.text ? `你的提问是：「${userMsg.text}」\n\n` : '') +
        `目前处于 **演示模式**，尚未连接真实大模型。\n\n` +
        `> 点击右上角 **⚙️ 设置**，选择 **Google Gemini**、**DeepSeek**、**OpenAI** 或 **Claude** 并填入 API Key，即可开始真实拍照识图与解题！`;
    } else {
      const q = (userMsg.text || '').trim();
      if (/公式|latex|math|\$|\\\(|\\\[/i.test(q)) {
        reply =
          `已开启 **LaTeX 数学公式渲染**：\n\n` +
          `行内公式：$E = mc^2$，勾股定理 \\(a^2 + b^2 = c^2\\)。\n\n` +
          `块级公式：\n` +
          `$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$\n` +
          `\\[\\int_0^1 x^2 \\, dx = \\frac{1}{3}, \\quad A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}\\]`;
      } else {
        reply =
          `你好！已收到消息：**「${q}」**\n\n` +
          `当前处于 **演示模式**。你可以：\n` +
          `- 点击左下角 **📷 相机按钮** 上传/拍摄照片\n` +
          `- 发送「公式」测试 LaTeX 数学公式渲染\n` +
          `- 点击右上角 **⚙️ 设置** 填入 **Gemini / DeepSeek / OpenAI / Claude** API Key\n` +
          `- 点击左上角 **计算器** 或按 \`Esc\` 随时伪装返回`;
      }
    }

    const chars = Array.from(reply);
    for (let i = 0; i < chars.length; i += 2) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      onToken(chars.slice(i, i + 2).join(''));
      await new Promise((r) => setTimeout(r, 15));
    }
  }

  // Text to send for a message. A photo dropped to free storage leaves a note, so a
  // photo-only turn doesn't vanish and break the user/assistant order.
  function messageTextForModel(m) {
    const lost = (m.images || []).filter((img) => !img.dataUrl).length;
    return [lost ? `[${lost} 张图片已过期，无法查看]` : '', m.text].filter(Boolean).join('\n');
  }

  async function streamGeminiReply(historyMsgs, onToken, signal) {
    const cfg = getProviderConfig('gemini');
    if (!cfg.apiKey) throw new Error('请先在设置中填写 Gemini API Key');

    const base = cfg.baseUrl.replace(/\/+$/, '');
    const model = cfg.model.replace(/^models\//, '');
    const url = `${base}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey)}`;

    const contents = [];
    for (const m of historyMsgs) {
      if (m.error) continue;
      const parts = [];
      if (m.images && m.images.length) {
        for (const img of m.images) {
          if (img.base64) {
            parts.push({ inlineData: { mimeType: img.mimeType || 'image/jpeg', data: img.base64 } });
          }
        }
      }
      const text = messageTextForModel(m);
      if (text) parts.push({ text });
      if (parts.length) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
    }

    const body = { contents };
    if (settings.systemPrompt && settings.systemPrompt.trim()) {
      body.systemInstruction = { parts: [{ text: settings.systemPrompt.trim() }] };
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Gemini 请求失败 (${resp.status})：${errText.slice(0, 180) || resp.statusText}`);
    }

    let streamError = '';
    await readSSEStream(resp, (dataStr) => {
      if (dataStr === '[DONE]') return;
      try {
        const json = JSON.parse(dataStr);
        if (json?.error) streamError = json.error.message || '未知错误';
        if (json?.promptFeedback?.blockReason) streamError = `内容被拦截（${json.promptFeedback.blockReason}）`;
        const candidate = json?.candidates?.[0];
        for (const part of candidate?.content?.parts || []) {
          if (part.text && !part.thought) onToken(part.text);
        }
        if (candidate?.finishReason === 'MAX_TOKENS') onToken(TRUNCATED_NOTE);
      } catch {
        // Ignore
      }
    });
    if (streamError) throw new Error(`Gemini 响应中断：${streamError}`);
  }

  async function streamOpenAICompatReply(historyMsgs, onToken, signal, provider = 'openai') {
    const providerLabel = provider === 'deepseek' ? 'DeepSeek' : 'OpenAI';
    const cfg = getProviderConfig(provider);
    if (!cfg.apiKey) throw new Error(`请先在设置中填写 ${providerLabel} API Key`);

    const url = buildOpenAICompatUrl(cfg.baseUrl, provider);
    const model = cfg.model;

    const messages = [];
    if (settings.systemPrompt && settings.systemPrompt.trim()) {
      messages.push({ role: 'system', content: settings.systemPrompt.trim() });
    }

    for (const m of historyMsgs) {
      if (m.error) continue;
      const usableImages = (m.images || []).filter((img) => Boolean(img.dataUrl));
      if (m.role === 'user' && usableImages.length > 0) {
        const content = [{ type: 'text', text: messageTextForModel(m) || '请分析这张图片。' }];
        for (const img of usableImages) {
          content.push({ type: 'image_url', image_url: { url: img.dataUrl } });
        }
        messages.push({ role: 'user', content });
      } else if (messageTextForModel(m)) {
        messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: messageTextForModel(m) });
      }
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({ model, stream: true, messages }),
      signal
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const imageHint = provider === 'deepseek' && resp.status === 400 && /image_url|vision|multimodal/i.test(errText)
        ? '（提示：传图识图请将模型切换为 deepseek-flash 或使用 Gemini）'
        : '';
      throw new Error(`${providerLabel} 请求失败 (${resp.status})：${errText.slice(0, 180) || resp.statusText}${imageHint}`);
    }

    let streamError = '';
    await readSSEStream(resp, (dataStr) => {
      if (dataStr === '[DONE]') return;
      try {
        const json = JSON.parse(dataStr);
        if (json?.error) streamError = json.error.message || '未知错误';
        const deltaObj = json?.choices?.[0]?.delta;
        const delta = deltaObj?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          onToken(delta);
        }
        if (json?.choices?.[0]?.finish_reason === 'length') onToken(TRUNCATED_NOTE);
      } catch {
        // Ignore
      }
    });
    if (streamError) throw new Error(`${providerLabel} 响应中断：${streamError}`);
  }

  async function buildClaudeError(resp) {
    const errText = await resp.text().catch(() => '');
    return new Error(`Claude 请求失败 (${resp.status})：${errText.slice(0, 180) || resp.statusText}`);
  }

  function claudeEndpoint(baseUrl) {
    const clean = (baseUrl || PROVIDER_DEFAULTS.claude.baseUrl).trim().replace(/\/+$/, '');
    if (clean.endsWith('/v1/messages')) return clean;
    return clean.endsWith('/v1') ? `${clean}/messages` : `${clean}/v1/messages`;
  }

  function claudeHeaders(apiKey) {
    return {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      // Required for calling the API directly from a browser (CORS)
      'anthropic-dangerous-direct-browser-access': 'true'
    };
  }

  async function streamClaudeReply(historyMsgs, onToken, signal) {
    const cfg = getProviderConfig('claude');
    if (!cfg.apiKey) throw new Error('请先在设置中填写 Claude API Key');

    const messages = [];
    for (const m of historyMsgs) {
      if (m.error) continue;
      const content = [];
      for (const img of m.images || []) {
        if (img.base64) {
          content.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType || 'image/jpeg', data: img.base64 } });
        }
      }
      const text = messageTextForModel(m);
      if (text) content.push({ type: 'text', text });
      if (content.length) messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content });
    }

    const body = { model: cfg.model, max_tokens: 16000, stream: true, messages };
    if (settings.systemPrompt && settings.systemPrompt.trim()) {
      body.system = settings.systemPrompt.trim();
    }

    const resp = await fetch(claudeEndpoint(cfg.baseUrl), {
      method: 'POST',
      headers: claudeHeaders(cfg.apiKey),
      body: JSON.stringify(body),
      signal
    });
    if (!resp.ok) throw await buildClaudeError(resp);

    let streamError = '';
    await readSSEStream(resp, (dataStr) => {
      let json;
      try {
        json = JSON.parse(dataStr);
      } catch {
        return;
      }
      if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta') {
        onToken(json.delta.text);
      } else if (json.type === 'message_delta' && json.delta?.stop_reason === 'max_tokens') {
        onToken(TRUNCATED_NOTE);
      } else if (json.type === 'error') {
        streamError = json.error?.message || '未知错误';
      }
    });
    if (streamError) throw new Error(`Claude 响应中断：${streamError}`);
  }

  async function readSSEStream(resp, onDataLine) {
    if (!resp.body) throw new Error('当前浏览器环境不支持流式响应');
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) {
          const payload = trimmed.slice(5).trim();
          if (payload) onDataLine(payload);
        }
      }
    }
    if (buffer.trim().startsWith('data:')) {
      const payload = buffer.trim().slice(5).trim();
      if (payload) onDataLine(payload);
    }
  }

  async function handleSendOrStop() {
    if (isStreaming) {
      if (currentAbortController) currentAbortController.abort();
      return;
    }
    const text = dom.chatInput.value.trim();
    if (imagesProcessing || (!text && !pendingImages.length)) return;

    dom.chatEmpty.hidden = true;
    const userMsg = { id: `u_${Date.now()}`, role: 'user', text, images: pendingImages.slice() };
    const assistantMsg = { id: `a_${Date.now() + 1}`, role: 'assistant', text: '', pending: true };

    chatMessages.push(userMsg);
    const contextSnapshot = chatMessages.slice(-CONTEXT_LIMIT);
    // Providers (notably Gemini) reject a conversation that starts with an assistant turn
    while (contextSnapshot.length && contextSnapshot[0].role !== 'user') contextSnapshot.shift();
    chatMessages.push(assistantMsg);
    // Save right away so switching chats mid-reply cannot lose this conversation
    saveMessages();

    dom.chatInput.value = '';
    dom.chatInput.style.height = 'auto';
    pendingImages = [];
    renderPendingImages();

    appendMessageElement(userMsg);
    const assistantBubble = appendMessageElement(assistantMsg);
    scrollChatToBottom();

    isStreaming = true;
    currentAbortController = new AbortController();
    updateSendButtonState();

    let renderTimer = null;
    const renderReply = () => {
      clearTimeout(renderTimer);
      renderTimer = null;
      // Follow the reply only if the reader hasn't scrolled up
      const follow = isChatNearBottom();
      renderMessageContent(assistantBubble, assistantMsg);
      if (follow) scrollChatToBottom();
    };

    const onToken = (chunk) => {
      assistantMsg.pending = false;
      assistantMsg.text += chunk;
      // Re-rendering the whole reply per token gets slow on long answers, so batch it
      if (!renderTimer) renderTimer = setTimeout(renderReply, 80);
    };

    try {
      if (settings.provider === 'gemini') {
        await streamGeminiReply(contextSnapshot, onToken, currentAbortController.signal);
      } else if (settings.provider === 'deepseek' || settings.provider === 'openai') {
        await streamOpenAICompatReply(contextSnapshot, onToken, currentAbortController.signal, settings.provider);
      } else if (settings.provider === 'claude') {
        await streamClaudeReply(contextSnapshot, onToken, currentAbortController.signal);
      } else {
        await streamDemoReply(userMsg, onToken, currentAbortController.signal);
      }
      if (!assistantMsg.text) {
        assistantMsg.pending = false;
        assistantMsg.text = '（模型未返回文本内容）';
      }
    } catch (err) {
      assistantMsg.pending = false;
      if (err && err.name === 'AbortError') {
        if (!assistantMsg.text) assistantMsg.text = '（已停止生成）';
      } else {
        assistantMsg.error = err instanceof TypeError ? '网络连接失败或中断，请检查网络后重试' : err?.message || '请求出现异常，请检查网络或 API 配置';
      }
    } finally {
      renderReply();
      isStreaming = false;
      currentAbortController = null;
      updateSendButtonState();
      saveMessages();
    }
  }

  // ==================== SETTINGS SHEET ====================
  function renderPresetChips(provider) {
    const presets = PROVIDER_DEFAULTS[provider]?.presets || [];
    dom.modelPresets.innerHTML = presets
      .map((m) => `<button type="button" class="preset-chip" data-model="${escapeHtml(m)}">${escapeHtml(m)}</button>`)
      .join('');
  }

  function snapshotCurrentProviderDraft() {
    if (!settingsDraftProviders || editingProvider === 'demo') return;
    if (!settingsDraftProviders[editingProvider]) return;
    settingsDraftProviders[editingProvider] = {
      baseUrl: dom.settingBaseUrl.value.trim(),
      apiKey: dom.settingApiKey.value.trim(),
      model: dom.settingModel.value.trim()
    };
  }

  function applyProviderFieldsFromDraft(provider) {
    const isDemo = provider === 'demo';
    dom.apiFields.hidden = isDemo;
    dom.testStatus.textContent = '';
    dom.testStatus.className = 'test-status';
    dom.settingApiKey.type = 'password';
    dom.btnToggleKey.textContent = '显示';
    if (isDemo) return;

    const defaults = PROVIDER_DEFAULTS[provider];
    const draft = settingsDraftProviders?.[provider] || {};
    dom.settingBaseUrl.placeholder = defaults.baseUrl;
    dom.settingModel.placeholder = defaults.model;
    renderPresetChips(provider);

    dom.settingBaseUrl.value = draft.baseUrl || defaults.baseUrl;
    dom.settingApiKey.value = draft.apiKey || '';
    dom.settingModel.value = draft.model || defaults.model;
  }

  function openSettingsSheet() {
    settingsDraftProviders = cloneProviders(settings.providers);
    editingProvider = settings.provider || 'demo';

    dom.settingProvider.value = editingProvider;
    dom.settingSystemPrompt.value = settings.systemPrompt || '';
    if (dom.settingTheme) dom.settingTheme.value = settings.theme || 'system';
    dom.settingPasscode.value = settings.passcode || '';
    dom.settingPasscodeEnabled.checked = Boolean(settings.passcodeEnabled);
    dom.settingIconEnabled.checked = Boolean(settings.iconEntryEnabled);

    applyProviderFieldsFromDraft(editingProvider);
    dom.settingsSheet.classList.add('open');
    pushOverlayEntry();
    dom.settingsSheet.removeAttribute('aria-hidden');
  }

  function closeSettingsSheet() {
    dropOverlayEntry(dom.settingsSheet);
    dom.settingsSheet.classList.remove('open');
    dom.settingsSheet.setAttribute('aria-hidden', 'true');
    applyTheme(settings.theme);
  }

  function handleSaveSettings() {
    snapshotCurrentProviderDraft();
    const rawPasscode = dom.settingPasscode.value.replace(/[^0-9]/g, '');
    if (!dom.settingIconEnabled.checked && !(dom.settingPasscodeEnabled.checked && rawPasscode)) {
      showToast('至少保留一种进入方式：暗号密码或 ⋮ 图标');
      return;
    }
    const selectedTheme = dom.settingTheme ? dom.settingTheme.value : (settings.theme || 'system');

    settings = {
      provider: editingProvider,
      providers: cloneProviders(settingsDraftProviders),
      systemPrompt: dom.settingSystemPrompt.value.trim(),
      theme: ['system', 'light', 'dark'].includes(selectedTheme) ? selectedTheme : 'system',
      passcode: rawPasscode,
      passcodeEnabled: dom.settingPasscodeEnabled.checked,
      iconEntryEnabled: dom.settingIconEnabled.checked
    };

    saveSettings();
    applyTheme(settings.theme);
    updateModelBadge();
    closeSettingsSheet();
    showToast('设置已保存');
  }

  async function testApiConnection() {
    const provider = dom.settingProvider.value;
    const apiKey = dom.settingApiKey.value.trim();
    const baseUrl = dom.settingBaseUrl.value.trim();
    const model = dom.settingModel.value.trim();

    if (provider === 'demo') return;
    if (!apiKey) {
      dom.testStatus.textContent = '请先填写 API Key';
      dom.testStatus.className = 'test-status err';
      return;
    }

    dom.btnTestApi.disabled = true;
    dom.testStatus.textContent = '正在测试连接...';
    dom.testStatus.className = 'test-status';

    try {
      let resp;
      if (provider === 'gemini') {
        const cleanBase = (baseUrl || PROVIDER_DEFAULTS.gemini.baseUrl).replace(/\/+$/, '');
        const targetModel = (model || PROVIDER_DEFAULTS.gemini.model).replace(/^models\//, '');
        const url = `${cleanBase}/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
            generationConfig: { maxOutputTokens: 8 }
          })
        });
      } else if (provider === 'claude') {
        resp = await fetch(claudeEndpoint(baseUrl), {
          method: 'POST',
          headers: claudeHeaders(apiKey),
          body: JSON.stringify({
            model: model || PROVIDER_DEFAULTS.claude.model,
            max_tokens: 8,
            messages: [{ role: 'user', content: 'hi' }]
          })
        });
      } else {
        const url = buildOpenAICompatUrl(baseUrl, provider);
        const targetModel = model || PROVIDER_DEFAULTS[provider]?.model || PROVIDER_DEFAULTS.openai.model;
        const payload = { model: targetModel, messages: [{ role: 'user', content: 'hi' }] };
        if (provider === 'openai' && /^(gpt-5|o1|o3|o4)/i.test(targetModel)) {
          payload.max_completion_tokens = 16;
        } else {
          payload.max_tokens = 8;
        }
        resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(payload)
        });
      }

      if (resp.ok) {
        dom.testStatus.textContent = '连接成功 ✓';
        dom.testStatus.className = 'test-status ok';
      } else {
        const errHint = resp.status === 401 || resp.status === 403
          ? 'Key 无效或无权限'
          : resp.status === 402
            ? '余额或额度不足 (HTTP 402)'
            : resp.status === 404
              ? '模型名或接口地址有误'
              : `HTTP ${resp.status}`;
        dom.testStatus.textContent = `失败：${errHint}`;
        dom.testStatus.className = 'test-status err';
      }
    } catch {
      dom.testStatus.textContent = '网络或跨域 (CORS) 不可达';
      dom.testStatus.className = 'test-status err';
    } finally {
      dom.btnTestApi.disabled = false;
    }
  }

  // ==================== FORCE UPDATE ====================
  // Re-downloads the app files past every cache, then reloads. localStorage
  // (API keys, settings, chat history) is deliberately left untouched.
  async function forceUpdate() {
    const btn = dom.btnForceUpdate;
    btn.disabled = true;
    btn.textContent = '正在更新...';

    const download = async (url) => {
      const resp = await fetch(url, { cache: 'reload' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return resp;
    };

    try {
      const pageUrl = location.href.split('#')[0];
      const html = await (await download(pageUrl)).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const assets = Array.from(doc.querySelectorAll('script[src], link[rel="stylesheet"], link[rel="manifest"]'))
        .map((el) => new URL(el.getAttribute('src') || el.getAttribute('href'), pageUrl))
        .filter((url) => url.origin === location.origin)
        .map((url) => url.href);
      await Promise.all(assets.map(download));

      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update().catch(() => {});
      }
      location.reload();
    } catch {
      btn.disabled = false;
      btn.textContent = '强制更新到最新版';
      showToast('更新失败，请检查网络后重试');
    }
  }

  // ==================== IN-APP CAMERA & LIGHTBOX ====================
  function stopCameraStream() {
    if (activeCameraStream) {
      activeCameraStream.getTracks().forEach((track) => track.stop());
      activeCameraStream = null;
    }
    if (dom.cameraVideo) {
      dom.cameraVideo.srcObject = null;
    }
  }

  function closeInAppCamera() {
    stopCameraStream();
    dropOverlayEntry(dom.cameraModal);
    dom.cameraModal.classList.remove('open');
    dom.cameraModal.setAttribute('aria-hidden', 'true');
  }

  async function startCameraStream(facingMode) {
    stopCameraStream();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });
    // The user may have closed the camera while the permission prompt was open;
    // release the stream instead of leaving the camera running in the background.
    if (!dom.cameraModal.classList.contains('open')) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    stopCameraStream(); // a second request may have finished first
    activeCameraStream = stream;
    dom.cameraVideo.srcObject = stream;
    await dom.cameraVideo.play().catch(() => {});
  }

  async function openInAppCamera() {
    if (pendingImages.length >= 4) {
      showToast('单条消息最多上传 4 张图片');
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      dom.cameraInput.click();
      return;
    }
    try {
      dom.cameraModal.classList.add('open');
      pushOverlayEntry();
      dom.cameraModal.removeAttribute('aria-hidden');
      await startCameraStream(cameraFacingMode);
    } catch {
      closeInAppCamera();
      // Fallback to native system camera capture input
      dom.cameraInput.click();
    }
  }

  async function flipCameraFacing() {
    cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
    try {
      await startCameraStream(cameraFacingMode);
    } catch {
      cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
      showToast('无法切换摄像头');
      // startCameraStream already stopped the old stream; bring the previous camera back
      await startCameraStream(cameraFacingMode).catch(() => closeInAppCamera());
    }
  }

  function captureCameraFrame() {
    const video = dom.cameraVideo;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const maxDim = 1400;
    let width = video.videoWidth;
    let height = video.videoHeight;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const base64 = dataUrl.split(',')[1] || '';
    const sizeKB = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));

    pendingImages.push({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: `camera_${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
      dataUrl,
      base64,
      width,
      height,
      sizeKB
    });

    closeInAppCamera();
    renderPendingImages();
    updateSendButtonState();
  }

  function openLightbox(src) {
    dom.lightboxImg.src = src;
    dom.lightbox.classList.add('open');
    pushOverlayEntry();
    dom.lightbox.removeAttribute('aria-hidden');
  }

  function closeLightbox() {
    dropOverlayEntry(dom.lightbox);
    dom.lightbox.classList.remove('open');
    dom.lightbox.setAttribute('aria-hidden', 'true');
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    // Keypad
    dom.keypad.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      haptic(btn.dataset.action === 'equals' ? 20 : 12);
      if (btn.dataset.digit !== undefined) inputDigit(btn.dataset.digit);
      else if (btn.dataset.op) inputOperator(btn.dataset.op);
      else if (btn.dataset.action === 'clear') resetCalculatorAll();
      else if (btn.dataset.action === 'paren') inputParen();
      else if (btn.dataset.action === 'percent') inputPercent();
      else if (btn.dataset.action === 'decimal') inputDecimal();
      else if (btn.dataset.action === 'backspace') backspaceExpr();
      else if (btn.dataset.action === 'equals') evaluateEquals();
    });

    // Collapsible scientific panel
    dom.sciPanel.addEventListener('click', (e) => {
      const btn = e.target.closest('.sci-btn');
      if (btn) haptic();
      if (btn && btn.dataset.sci) inputSciToken(btn.dataset.sci);
    });
    dom.btnSciToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.mode-btn');
      if (!btn) return;
      haptic();
      const mode = btn.dataset.mode;
      if (mode === 'conv') {
        showToast('单位换算暂不可用');
        return;
      }
      dom.sciPanel.hidden = mode !== 'fx';
      dom.btnSciToggle.querySelectorAll('.mode-btn').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
    });

    // Discreet top-right ⋮ icon entry
    dom.btnSecretEntry.addEventListener('click', () => {
      if (settings.iconEntryEnabled) {
        openChatView();
      } else {
        openHistorySheet();
      }
    });

    // Fullscreen triggers (double-tap readout, sci-panel button, or chat header button)
    dom.calcReadout.addEventListener('dblclick', toggleBrowserFullscreen);
    dom.btnCalcFullscreen.addEventListener('click', toggleBrowserFullscreen);
    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('webkitfullscreenchange', syncFullscreenState);

    // History sheet
    dom.btnHistory.addEventListener('click', openHistorySheet);
    dom.btnCloseHistory.addEventListener('click', closeHistorySheet);
    dom.historySheet.addEventListener('click', (e) => {
      if (e.target === dom.historySheet) closeHistorySheet();
    });
    dom.btnClearHistory.addEventListener('click', () => {
      calcHistory = [];
      saveHistory();
      renderHistoryList();
    });
    dom.historyList.addEventListener('click', (e) => {
      const itemBtn = e.target.closest('.history-item');
      if (!itemBtn) return;
      const entry = calcHistory[Number(itemBtn.dataset.index)];
      if (!entry) return;
      calc.expr = entry.result.replace(/,/g, '');
      calc.justEvaluated = true;
      calc.isError = false;
      renderCalculator();
      closeHistorySheet();
    });

    // Chat header
    dom.btnBackCalc.addEventListener('click', openCalcView);
    dom.modelBadge.addEventListener('click', openSettingsSheet);
    dom.btnSettings.addEventListener('click', openSettingsSheet);
    dom.btnNewChat.addEventListener('click', () => {
      startNewConversation();
    });
    dom.btnConversations.addEventListener('click', openConversationSheet);
    dom.btnCloseConvos.addEventListener('click', closeConversationSheet);
    dom.convoList.addEventListener('click', handleConversationClick);
    dom.convoSheet.addEventListener('click', (e) => {
      if (e.target === dom.convoSheet) closeConversationSheet();
    });

    // Suggestion chips
    dom.suggestionGrid.addEventListener('click', (e) => {
      const chip = e.target.closest('.suggestion-chip');
      if (!chip) return;
      dom.chatInput.value = chip.dataset.prompt || '';
      dom.chatInput.dispatchEvent(new Event('input'));
      dom.chatInput.focus();
      if (pendingImages.length === 0) {
        if (chip.dataset.photoMode === 'camera') openInAppCamera();
        else if (chip.dataset.photoMode === 'gallery') dom.imageInput.click();
      }
    });

    // Direct camera capture, gallery upload, paste, drag & drop
    dom.btnTakePhoto.addEventListener('click', openInAppCamera);
    dom.btnCameraClose.addEventListener('click', closeInAppCamera);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && activeCameraStream) closeInAppCamera(); // don't keep filming in the background
    });
    dom.btnCameraFlip.addEventListener('click', flipCameraFacing);
    dom.btnCameraShutter.addEventListener('click', captureCameraFrame);
    dom.btnCameraNative.addEventListener('click', () => {
      closeInAppCamera();
      dom.cameraInput.click();
    });
    dom.cameraInput.addEventListener('change', () => {
      if (dom.cameraInput.files?.length) {
        addImageFiles(dom.cameraInput.files);
        dom.cameraInput.value = '';
      }
    });

    dom.btnUploadPhoto.addEventListener('click', () => dom.imageInput.click());
    dom.imageInput.addEventListener('change', () => {
      if (dom.imageInput.files?.length) {
        addImageFiles(dom.imageInput.files);
        dom.imageInput.value = '';
      }
    });
    dom.imagePreviewStrip.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('.preview-remove');
      if (!rmBtn) return;
      pendingImages = pendingImages.filter((img) => img.id !== rmBtn.dataset.removeId);
      renderPendingImages();
      updateSendButtonState();
    });
    dom.chatInput.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        addImageFiles(files);
      }
    });

    let dragDepth = 0;
    dom.chatView.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepth += 1;
        dom.dropOverlay.classList.add('active');
      }
    });
    dom.chatView.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    dom.chatView.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dom.dropOverlay.classList.remove('active');
    });
    dom.chatView.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dom.dropOverlay.classList.remove('active');
      if (e.dataTransfer?.files?.length) addImageFiles(e.dataTransfer.files);
    });

    // Composer input & send
    dom.chatInput.addEventListener('input', () => {
      dom.chatInput.style.height = 'auto';
      dom.chatInput.style.height = `${Math.min(dom.chatInput.scrollHeight, 112)}px`;
      updateSendButtonState();
    });
    dom.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        // While a reply is streaming the button means "stop"; Enter must not trigger that
        if (!isStreaming && !dom.btnSend.disabled) handleSendOrStop();
      }
    });
    dom.btnSend.addEventListener('click', handleSendOrStop);

    // Stay at the newest message when the keyboard opens or photos finish loading
    dom.chatMessages.addEventListener('scroll', () => { chatPinned = isChatNearBottom(); }, { passive: true });
    dom.chatMessages.addEventListener('load', () => { if (chatPinned) scrollChatToBottom(); }, true);
    if (typeof ResizeObserver === 'function') {
      let lastHeight = 0;
      new ResizeObserver(() => {
        const height = dom.chatMessages.clientHeight;
        if (height !== lastHeight && chatPinned) scrollChatToBottom();
        lastHeight = height;
      }).observe(dom.chatMessages);
    }

    // Lightbox & copy code
    dom.chatMessages.addEventListener('click', (e) => {
      const img = e.target.closest('.msg-img');
      if (img) { openLightbox(img.src); return; }
      const copyBtn = e.target.closest('.copy-code-btn');
      if (copyBtn) {
        const codeEl = copyBtn.closest('.code-block')?.querySelector('pre code');
        if (codeEl && navigator.clipboard) {
          navigator.clipboard.writeText(codeEl.textContent || '').then(() => {
            copyBtn.textContent = '已复制';
            setTimeout(() => { copyBtn.textContent = '复制'; }, 1500);
          }).catch(() => showToast('复制失败'));
        }
      }
    });

    // Settings sheet
    dom.btnCloseSettings.addEventListener('click', closeSettingsSheet);
    dom.settingsSheet.addEventListener('click', (e) => {
      if (e.target === dom.settingsSheet) closeSettingsSheet();
    });
    dom.settingProvider.addEventListener('change', () => {
      snapshotCurrentProviderDraft();
      editingProvider = dom.settingProvider.value;
      applyProviderFieldsFromDraft(editingProvider);
    });
    if (dom.settingTheme) {
      dom.settingTheme.addEventListener('change', () => {
        applyTheme(dom.settingTheme.value);
      });
    }
    if (window.matchMedia) {
      const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
      const onSystemThemeChange = () => {
        if ((settings.theme || 'system') === 'system') applyTheme('system');
      };
      if (typeof darkMedia.addEventListener === 'function') {
        darkMedia.addEventListener('change', onSystemThemeChange);
      } else if (typeof darkMedia.addListener === 'function') {
        darkMedia.addListener(onSystemThemeChange);
      }
    }
    dom.modelPresets.addEventListener('click', (e) => {
      const chip = e.target.closest('.preset-chip');
      if (chip) dom.settingModel.value = chip.dataset.model || '';
    });
    dom.btnToggleKey.addEventListener('click', () => {
      const isPassword = dom.settingApiKey.type === 'password';
      dom.settingApiKey.type = isPassword ? 'text' : 'password';
      dom.btnToggleKey.textContent = isPassword ? '隐藏' : '显示';
    });
    dom.settingPasscode.addEventListener('input', () => {
      dom.settingPasscode.value = dom.settingPasscode.value.replace(/[^0-9]/g, '');
    });
    dom.btnTestApi.addEventListener('click', testApiConnection);
    dom.btnSaveSettings.addEventListener('click', handleSaveSettings);
    dom.btnForceUpdate.addEventListener('click', forceUpdate);

    dom.btnCloseLightbox.addEventListener('click', closeLightbox);
    dom.lightbox.addEventListener('click', (e) => {
      if (e.target === dom.lightbox) closeLightbox();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (dom.cameraModal.classList.contains('open')) { closeInAppCamera(); return; }
        if (dom.lightbox.classList.contains('open')) { closeLightbox(); return; }
        if (dom.settingsSheet.classList.contains('open')) { closeSettingsSheet(); return; }
        if (dom.convoSheet.classList.contains('open')) { closeConversationSheet(); return; }
        if (dom.historySheet.classList.contains('open')) { closeHistorySheet(); return; }
        if (activeView === 'chat') { openCalcView(); return; }
        resetCalculatorAll();
        return;
      }

      if (activeView !== 'calc' || dom.historySheet.classList.contains('open')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return; // browser shortcuts such as Ctrl+-

      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); inputDigit(e.key); }
      else if (e.key === '.') { e.preventDefault(); inputDecimal(); }
      else if (['+', '-', '*', '/'].includes(e.key)) { e.preventDefault(); inputOperator(e.key); }
      else if (e.key === '%') { e.preventDefault(); inputPercent(); }
      else if (e.key === '(' || e.key === ')') { e.preventDefault(); inputParen(); }
      else if (e.key === '^') { e.preventDefault(); inputSciToken('pow'); }
      else if (e.key === '!') { e.preventDefault(); inputSciToken('fact'); }
      else if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); evaluateEquals(); }
      else if (e.key === 'Backspace') { e.preventDefault(); backspaceExpr(); }
    });
  }

  // ==================== INIT ====================
  function init() {
    applyTheme(settings.theme);
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    if (window.matchMedia?.('(display-mode: fullscreen)').matches) {
      document.documentElement.classList.add('pwa-fullscreen');
    }
    syncFullscreenState();
    updateClock();
    setInterval(updateClock, 15000);
    initBatteryStatus();
    renderCalculator();
    updateModelBadge();
    renderAllMessages();
    updateSendButtonState();
    bindEvents();
    bindBackNavigation();
    document.addEventListener('click', keepFullscreen);
    loadKatex();
  }

  init();
})();
