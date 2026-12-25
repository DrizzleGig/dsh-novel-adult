window.__ModuleLoader__.load({
  id: "dsh-novel-adult",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    /* ---------- remote 契约（与 lib/remote-contract.js 保持一致） ---------- */
    const scalar = (v) => ({ parse: (x) => { v(x); return x; }, safeParse: (x) => { try { v(x); return { success: true, data: x }; } catch (e) { return { success: false, error: e }; } } });
    const sid = scalar((v) => { if (typeof v !== "string" || !v) throw new Error("bad sessionId"); });
    const obj = scalar((v) => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("bad options"); });
    const res = scalar((v) => { if (!v || typeof v !== "object") throw new Error("bad result"); });
    const codec = (t, s2) => ({ mode: "strict", typeSymbol: t, create: () => s2 });
    const param = (n, s2) => ({ name: n, wire: n, source: "json", codec: codec(n, s2) });
    const invoke = (m, ps) => ({ id: `dsh-novel-adult#adultPanel/${m}`, namespace: "adultPanel", service: "adultPanel", method: m, invocation: { kind: "direct" }, parameters: [param("sessionId", sid), ...ps], result: codec("AdultResult", res) });
    const REMOTE = {
      package: "dsh-novel-adult",
      descriptors: [
        invoke("status", []),
        invoke("setMode", [param("options", obj)]),
        invoke("setConsent", [param("options", obj)]),
        invoke("listProfiles", []),
        invoke("importSamples", [param("options", obj)]),
        invoke("saveProfile", [param("options", obj)]),
        invoke("deleteProfile", [param("options", obj)]),
        invoke("selectProfile", [param("options", obj)]),
        invoke("previewPrompt", []),
        invoke("syncStatus", [param("options", obj)]),
        invoke("setTurn", [param("options", obj)]),
        invoke("useRevision", [param("options", obj)]),
        invoke("reviewText", [param("options", obj)]),
      ],
    };

    const TAB_ID = "dsh-novel-adult";
    const TAB_KIND = "dsh-novel-adult";

    /**
     * 12 套底色。面板里所有颜色都走 CSS 变量（见 CSS），
     * 切换主题只改根节点上的变量，样式对象不用重建。
     */
    const THEMES = [
      { id: "paper", label: "纸白", dark: false, bg: "#faf7f2", card: "#ffffff", softer: "#f2ece3", line: "#e6ded2", ink: "#2b2526", muted: "#6f655f", faint: "#948a83", accent: "#8c3b46", onAccent: "#fffaf5" },
      { id: "cream", label: "米黄", dark: false, bg: "#f8f1df", card: "#fffaf0", softer: "#f0e6cf", line: "#e4d7bb", ink: "#3b3327", muted: "#665b4b", faint: "#837662", accent: "#8a6134", onAccent: "#fffaf5" },
      { id: "green", label: "护眼绿", dark: false, bg: "#e9f1e4", card: "#f7fbf3", softer: "#dde9d6", line: "#cfdec6", ink: "#28372a", muted: "#566451", faint: "#73806b", accent: "#3f6b45", onAccent: "#f7fbf3" },
      { id: "sakura", label: "樱粉", dark: false, bg: "#fdeef1", card: "#fff8fa", softer: "#f8e2e8", line: "#efd3da", ink: "#3a2a2e", muted: "#77606a", faint: "#9c828b", accent: "#a0445e", onAccent: "#fff8fa" },
      { id: "ocean", label: "海盐", dark: false, bg: "#eaf2f7", card: "#ffffff", softer: "#dceaf2", line: "#cbdde8", ink: "#24333c", muted: "#566a75", faint: "#7d919b", accent: "#2f6f86", onAccent: "#f4fbff" },
      { id: "forest", label: "森野", dark: false, bg: "#eef2e6", card: "#fbfdf6", softer: "#e2e9d6", line: "#d3ddc4", ink: "#2c3327", muted: "#5c6653", faint: "#7f8973", accent: "#466c30", onAccent: "#fbfdf6" },
      { id: "coffee", label: "咖啡", dark: false, bg: "#f2e9df", card: "#fffaf4", softer: "#e9dccd", line: "#dcc9b6", ink: "#332a22", muted: "#6d5b4b", faint: "#8f7a66", accent: "#8a5a3b", onAccent: "#fffaf4" },
      { id: "grape", label: "暮紫", dark: false, bg: "#f0edf7", card: "#fbf9ff", softer: "#e4dff1", line: "#d5cfe6", ink: "#2e2a3a", muted: "#615a75", faint: "#877f9b", accent: "#6d5aa8", onAccent: "#fbf9ff" },
      { id: "slate", label: "石墨", dark: false, bg: "#eceff2", card: "#ffffff", softer: "#e0e5ea", line: "#d0d7de", ink: "#262b31", muted: "#5a636c", faint: "#828c96", accent: "#4a6572", onAccent: "#f5f9fb" },
      { id: "sunset", label: "落日", dark: false, bg: "#fdf0e6", card: "#fffaf5", softer: "#f7e2d2", line: "#ecd0ba", ink: "#3a2b22", muted: "#74594a", faint: "#9a7d6a", accent: "#9c4b23", onAccent: "#fffaf5" },
      { id: "night", label: "夜蓝", dark: true, bg: "#1f2327", card: "#272c31", softer: "#2f353b", line: "#3a4148", ink: "#e8eae7", muted: "#a4aba3", faint: "#7d857e", accent: "#7fb08a", onAccent: "#12201a" },
      { id: "ink", label: "墨黑", dark: true, bg: "#14161a", card: "#1c2026", softer: "#242a31", line: "#313842", ink: "#e6e8ea", muted: "#9aa2ab", faint: "#737c86", accent: "#c8a25a", onAccent: "#1a160e" },
    ];
    const THEME_KEY = "dsh-novel-adult.theme";
    const readThemeId = () => {
      try {
        const saved = window.localStorage.getItem(THEME_KEY);
        return THEMES.some((item) => item.id === saved) ? saved : "paper";
      } catch {
        return "paper";
      }
    };
    const saveThemeId = (id) => {
      try {
        window.localStorage.setItem(THEME_KEY, id);
      } catch {
        /* 存不了就只在本次会话生效 */
      }
    };
    /** 把主题摊成根节点上的 CSS 变量。 */
    const themeVars = (T) => ({
      "--adult-bg": T.bg,
      "--adult-card": T.card,
      "--adult-softer": T.softer,
      "--adult-line": T.line,
      "--adult-ink": T.ink,
      "--adult-muted": T.muted,
      "--adult-faint": T.faint,
      "--adult-accent": T.accent,
      "--adult-on-accent": T.onAccent,
    });

    // 样式只作用于插件面板。标题栏按钮挂在另一个槽位，独立使用宿主前景色。
    const CSS = `
      .dna-panel {
        display:flex; flex-direction:column; position:relative; height:100%; min-height:0; width:100%;
        container-type:inline-size; isolation:isolate; background:var(--adult-bg); color:var(--adult-ink);
        font:13px/1.6 "Microsoft YaHei","PingFang SC",system-ui,sans-serif; overflow-wrap:anywhere;
        --accent:var(--adult-accent); --muted:var(--adult-muted); --border:var(--adult-line);
        --tint:color-mix(in srgb,var(--accent) 9%,var(--adult-card));
      }
      .dna-panel, .dna-panel * { box-sizing:border-box; min-width:0 }
      .dna-panel svg { flex:none; display:block }
      .dna-panel :is(button, input, select, textarea) { font:inherit; color:inherit; margin:0; max-width:100% }
      .dna-panel button {
        display:inline-flex; align-items:center; justify-content:center; gap:6px; cursor:pointer;
        background:var(--adult-card); border:1px solid var(--border); padding:5px 11px; border-radius:8px;
        min-height:34px; line-height:1.45; font-weight:500; text-align:center; white-space:normal;
      }
      .dna-panel button.primary { background:var(--accent); color:var(--adult-on-accent); border-color:var(--accent); font-weight:600 }
      .dna-panel button.quiet { background:transparent; border-color:transparent; color:var(--accent); padding-inline:6px }
      .dna-panel button.icon { padding:4px; width:33px; min-height:32px; flex:none; color:var(--muted); background:transparent; border-color:transparent }
      .dna-panel button.danger { color:var(--danger); border-color:color-mix(in srgb,var(--danger) 40%,var(--border)) }
      .dna-panel button:enabled:is(:hover,:active), .dna-panel button.icon[aria-expanded=true] {
        border-color:var(--accent); box-shadow:inset 0 0 0 100px color-mix(in srgb,var(--accent) 7%,transparent)
      }
      .dna-panel button.primary:enabled:hover { filter:brightness(1.09) }
      .dna-panel button:enabled:active { transform:translateY(1px) }
      .dna-panel :is(button,input,select,textarea,[tabindex]):focus-visible { outline:2px solid var(--accent); outline-offset:2px }
      .dna-panel :is(button,input,select,textarea):disabled { opacity:.58; cursor:not-allowed }
      .dna-panel :is(input:not([type=checkbox]),textarea,select) {
        display:block; width:100%; border:1px solid var(--border); background:var(--adult-bg);
        padding:8px 10px; border-radius:8px; resize:vertical; line-height:1.65;
      }
      .dna-panel :is(input,textarea)::placeholder { color:var(--muted); opacity:1 }
      .dna-panel label { display:flex; align-items:flex-start; gap:8px; cursor:pointer }
      .dna-panel input[type=checkbox] { appearance:auto; accent-color:var(--accent); margin-top:3px; width:16px; height:16px; flex:none }
      .dna-panel .bar { padding:10px 14px 0; background:var(--adult-card); border-bottom:1px solid var(--border); flex:none }
      .dna-panel .row { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
      .dna-panel .between { justify-content:space-between }
      .dna-panel .title { display:flex; align-items:center; gap:7px; font-size:15px; font-weight:650; flex:1; white-space:nowrap }
      .dna-panel .title svg, .dna-panel .label svg { color:var(--accent) }
      .dna-panel .badge { color:var(--accent); background:var(--tint); padding:2px 8px; border-radius:5px; font-size:12px; white-space:nowrap }
      .dna-panel .nav { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:4px; margin-top:6px }
      .dna-panel .nav button { border:0; border-radius:0; background:none; color:var(--muted); padding:9px 0; position:relative }
      .dna-panel .nav button[aria-selected=true] { color:var(--accent); font-weight:700 }
      .dna-panel .nav button[aria-selected=true]::after { content:""; position:absolute; bottom:0; height:3px; width:32px; border-radius:3px 3px 0 0; background:currentColor }
      .dna-panel .dirty { width:6px; height:6px; background:var(--accent); border-radius:50% }
      .dna-panel .scroll { overflow:auto; overscroll-behavior:contain; flex:1; padding:14px 14px 32px; scrollbar-width:thin }
      .dna-panel .page { width:100%; max-width:780px; margin:auto; display:grid; gap:12px }
      .dna-panel .block { padding:15px; border-radius:12px; border:1px solid var(--border); background:var(--adult-card); display:grid; gap:10px }
      .dna-panel button.block { display:flex; text-align:left }
      .dna-panel .label { font-size:14px; font-weight:650; display:flex; align-items:center; gap:7px }
      .dna-panel .note { font-size:12px; color:var(--muted); line-height:1.65 }
      .dna-panel .hero { background:linear-gradient(110deg,var(--tint),var(--adult-card)); border-color:color-mix(in srgb,var(--accent) 28%,var(--border)); gap:12px }
      .dna-panel .hero strong { display:block; color:var(--accent); font-weight:650; font-size:17px; margin-bottom:2px }
      .dna-panel .hero .row > div { flex:1 1 170px }
      .dna-panel .hero .row button { flex:auto; min-height:38px; max-width:100% }
      .dna-panel .tiers { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:7px }
      .dna-panel .tiers button { flex-direction:column; padding:9px 2px; gap:3px; line-height:1.5 }
      .dna-panel .tiers b { font:600 12px/1.5 system-ui,sans-serif; letter-spacing:.04em; color:var(--muted) }
      .dna-panel .tiers button[aria-pressed=true],.dna-panel .choices button[aria-pressed=true] {
        background:var(--tint); border-color:var(--accent); color:var(--accent); font-weight:650;
      }
      .dna-panel .tiers button[aria-pressed=true] b { color:inherit }
      .dna-panel .tiers button:disabled { opacity:.72 }
      .dna-panel .choices { display:flex; flex-wrap:wrap; gap:6px }
      .dna-panel .choices button { flex:1 1 auto; padding:5px 7px; font-size:12px }
      .dna-panel .palette { display:grid; gap:7px; grid-template-columns:repeat(auto-fit,minmax(86px,1fr)) }
      .dna-panel .swatch { width:13px; height:13px; border-radius:50%; flex:none }
      .dna-panel .hint,.dna-panel .alert { font-size:12px; background:var(--tint); border-radius:8px; padding:9px 11px; line-height:1.7 }
      .dna-panel .alert { color:var(--danger); background:color-mix(in srgb,var(--danger) 8%,var(--adult-card)) }
      .dna-panel ol { padding-left:1.6em; margin:0 }
      .dna-panel ol li + li { margin-top:8px }
      .dna-panel ol li::marker { font-weight:bold; color:var(--accent) }
      .dna-panel .list { list-style:none; padding:0; margin:0 }
      .dna-panel .list li { display:grid; gap:6px; padding:9px 0; border-top:1px solid var(--border) }
      .dna-panel .sections > div + div { border-top:1px solid var(--border) }
      .dna-panel .section { width:100%; display:flex; align-items:center; gap:7px; padding:10px 3px; background:none; border:0; font-size:13px; text-align:left }
      .dna-panel .section > span:first-child { flex:1 }
      .dna-panel .section[aria-expanded=true] { color:var(--accent); font-weight:bold }
      .dna-panel pre { font-size:12.5px; line-height:1.75; font-family:inherit; white-space:pre-wrap; overflow:auto; overflow-wrap:anywhere;
        margin:5px 0; padding:10px; max-height:260px; background:var(--adult-bg); color:var(--adult-ink); border-radius:6px }
      .dna-panel .toast { position:absolute; z-index:2; bottom:12px; left:50%; transform:translateX(-50%); width:max-content; max-width:90%;
        color:var(--adult-bg); background:var(--adult-ink); padding:7px 14px; border-radius:8px; font-size:12px; pointer-events:none }
      .dna-panel .presets { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px }
      .dna-panel .presets button { padding:6px 2px }
      .dna-panel .presets button[aria-pressed=true],.dna-panel pre.newer { background:var(--tint); color:var(--accent); border-color:var(--accent) }
      .dna-panel .series { display:grid; gap:13px }
      .dna-panel .number { color:var(--accent); font-variant-numeric:tabular-nums }
      .dna-panel .track { height:6px; margin-top:5px; border-radius:6px; background:var(--tint) }
      .dna-panel .track span { display:block; height:100%; background:var(--accent); border-radius:6px }
      .dna-panel .dirty { position:absolute; right:1px; top:4px }
      @container (max-width:430px) {
        .dna-panel .nav button svg { display:none }
        .dna-panel .nav { grid-template-columns:1fr 1fr 1fr 1.35fr 1fr; gap:1px }
      }
      @container (max-width:350px) {
        .dna-panel .bar { padding:8px 9px 0 }
        .dna-panel .scroll { padding:10px 9px 24px }
        .dna-panel .block { padding:12px; gap:9px }
        .dna-panel .row { gap:6px }
        .dna-panel .title { font-size:14px }
        .dna-panel .nav button { font-size:12px }
        .dna-panel .hero .row > div { flex-basis:100% }
      }
      @container (max-width:265px) {
        .dna-panel .title svg,.dna-panel .bar .badge { display:none }
        .dna-panel .tiers { grid-template-columns:repeat(2,minmax(0,1fr)) }
      }
      @container (min-width:540px) {
        .dna-panel .tiers button { flex-direction:row; gap:9px; padding:12px 4px }
        .dna-panel .scroll { padding:18px 20px 36px }
        .dna-panel .block { padding:18px 20px }
        .dna-panel .hero .row button { flex:0 1 auto; padding-inline:20px }
      }
    `;

    const pathsByName = {
      pen: "M4 20l5-1L21 7l-4-4L5 15l-1 5zm10-14 4 4M13 20h8",
      chart: "M3 3v17h18M6 15l5-6 4 3 6-8",
      book: "M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14",
      check: "M5 12l4 4L19 6",
      shield: "M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5l8-3zm-4 9 3 3 5-5",
      lines: "M4 5h16M4 10h10M4 15h16M4 20h7",
      refresh: "M20 10a8 8 0 1 0-2 8m2-13v5h-5",
      palette: "M12 3a9 9 0 0 0 0 18c4 0 0-5 4-5h2c5 0 4-13-6-13ZM7 12v.5M10 8v.5M15 8v.5M18 12v.5",
      power: "M12 3v9M6 6a9 9 0 1 0 12 0",
      levels: "M4 19v-3m5 3v-7m6 7V8m5 11V4",
      right: "M9 5l7 7-7 7", down: "M5 9l7 7 7-7",
    };
    function icon(name, size = 16) {
      return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        strokeWidth: name === "palette" ? 2.1 : 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
        h("path", { d: pathsByName[name] }));
    }
    const div = (className, ...children) => h("div", { className }, ...children);
    const label = (name, text) => div("label", icon(name), text);
    function Btn({ kind = "", ...props }) {
      return h("button", { type: "button", className: kind, ...props });
    }

    // Typert 网关会给结果套一层信封（data/value），业务结果在里面；两层都要解。
    const unwrap = (r) => {
      const payload = r && typeof r === "object" && (r.data !== undefined || r.value !== undefined)
        ? (r.data ?? r.value)
        : r;
      if (payload && payload.ok === false) {
        const error = new Error(payload.message ?? payload.error?.message ?? "调用失败");
        error.code = payload.code ?? payload.error?.code;
        throw error;
      }
      return payload;
    };

    const TIER_DESC = {
      L1: "暧昧、暗示、克制",
      L2: "写清发生什么，不做逐帧解剖",
      L3: "感官、身体与心理都写清楚",
      L4: "允许直白词汇，文学节奏优先",
    };

    const PRESETS = [
      ["日常", "把推进藏在一个日常动作里，用熟悉的小细节写出人物关系的变化。"],
      ["冲突", "双方各守一个不能让步的目标。用行动升级矛盾，让结尾付出代价。"],
      ["悬念", "从一个不合常理的细节切入，给出两种解释，留到后文验证。"],
      ["情感", "保持当前视角，把情绪放进动作、停顿和没说完的话里。"],
      ["转场", "用上一场的物件或声音衔接下一场，尽早交代时间、地点和新目标。"],
      ["收束", "回收本章开头的伏笔，写清人物做出的选择，留下一件尚待解决的事。"],
    ];
    const TABS = [
      ["writing", "写作", "pen"], ["learning", "档案", "book"],
      ["style", "文风", "chart"], ["prompt", "提示词", "lines"], ["consent", "确认", "shield"],
    ];
    const TIER_NAMES = { L1: "温和", L2: "中等", L3: "详细", L4: "露骨" };
    const TITLES = { policy: "创作边界", intensity: "场景强度", reference: "写法简报", craft: "叙事技巧", custom: "作者要求", scene: "本轮场景" };
    const problem = e => e?.code ? e.code + " " + e.message : e?.message ?? String(e);

    function withoutDraft(prev, key) {
      const next = { ...prev };
      delete next[key];
      return next;
    }

    function Panel(props) {
      return h(SessionPanel, { ...props, key: props.sessionId });
    }

    function SessionPanel({ sessionId, remote, connect }) {
      const uid = React.useId();
      const [tab, setTab] = useState("writing");
      const [themeId, setThemeId] = useState(readThemeId);
      const [paletteOpen, setPaletteOpen] = useState(false);
      const [state, setState] = useState(null);
      const [phase, setPhase] = useState("loading");
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(false);
      const [toast, setToast] = useState(null);
      const alive = useRef(true);
      const root = useRef(null);
      const scroller = useRef(null);
      const latest = useRef(null);
      const seq = useRef(0);
      const writing = useRef(false);
      const reading = useRef(false);
      const toastTimer = useRef(null);
      const service = useRef(remote);
      const [syncError, setSyncError] = useState("");
      const [checked, setChecked] = useState(false);
      const [source, setSource] = useState("paths");
      const [inputs, setInputs] = useState({});
      const [profileName, setProfileName] = useState("");
      const [overwrite, setOverwrite] = useState(false);
      const [drafts, setDrafts] = useState({});
      const [openSection, setOpenSection] = useState("");
      const [confirm, setConfirm] = useState(null);
      const [sceneOpen, setSceneOpen] = useState(false);
      const [sceneDraft, setSceneDraft] = useState(null);
      const [historyOpen, setHistoryOpen] = useState(false);
      const [selectedRevision, setSelectedRevision] = useState(null);
      const [forkName, setForkName] = useState("");
      const [omitted, setOmitted] = useState([]);
      const [reviewOpen, setReviewOpen] = useState(false);
      const [reviewText, setReviewText] = useState("");
      const [manualReport, setManualReport] = useState(null);

      const say = useCallback((msg) => {
        window.clearTimeout(toastTimer.current);
        setToast(msg);
        if (msg) toastTimer.current = window.setTimeout(() => setToast(null), 2400);
      }, []);

      function navigate(id, mode) {
        setTab(id);
        setPaletteOpen(false);
        setConfirm(null);
        setOverwrite(false);
        if (mode) setSource(mode);
        if (scroller.current) scroller.current.scrollTop = 0;
      }

      function tabKey(e, index) {
        const n = TABS.length;
        const next = { ArrowLeft: (index + n - 1) % n, ArrowRight: (index + 1) % n, Home: 0, End: n - 1 }[e.key];
        if (next === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        navigate(TABS[next][0]);
        e.currentTarget.parentNode.children[next].focus();
      }

      const display = useCallback((snap) => {
        if (snap?.sessionId !== sessionId || !snap.preview) throw new Error("请重启宿主以加载新版成人写作面板。");
        const prev = latest.current;
        latest.current = snap;
        setState(snap);
        setPhase("ready");
        setSyncError("");
        if (prev?.termsHash !== snap.termsHash || prev?.consent.accepted !== snap.consent.accepted) setChecked(false);
        if (prev?.workspace !== snap.workspace || prev?.profileId !== snap.profileId ||
            prev?.editor?.revision !== snap.editor?.revision) {
          setOverwrite(false);
          setSelectedRevision(null);
          setForkName("");
          setOmitted([]);
          setManualReport(null);
          setConfirm(null);
          if (prev?.profileId !== snap.profileId || prev?.workspace !== snap.workspace) {
            setHistoryOpen(false);
            setReviewText("");
            setReviewOpen(false);
          }
        }
        if (prev?.workspace !== snap.workspace || prev?.stateRevision !== snap.stateRevision) setConfirm(null);
        if (prev && prev.workspace !== snap.workspace) {
          setSceneDraft(null);
          setSceneOpen(false);
          setInputs({});
          setProfileName("");
        }
      }, [sessionId]);

      // 写请求优先。后台检查不会打断保存，也不清掉尚未处理的冲突提示。
      const load = useCallback(async (background = false, manual = false) => {
        if (writing.current || (background && reading.current)) return;
        const mine = ++seq.current;
        reading.current = true;
        try {
          if (!sessionId) throw new Error("请先打开会话。");
          const api = service.current ?? await connect?.();
          if (!api) throw new Error("面板服务未就绪，请重试或重启宿主。");
          service.current = api;
          const prev = latest.current;
          const snap = unwrap(background && prev
            ? await api.syncStatus(sessionId, { workspace: prev.workspace, stateRevision: prev.stateRevision, turnRevision: prev.turn?.revision })
            : await api.status(sessionId));
          if (!alive.current || mine !== seq.current) return;
          if (!snap?.unchanged) display(snap);
          if (!background) setError(null);
          if (manual) say("已刷新");
          setSyncError("");
        } catch (e) {
          if (!alive.current || mine !== seq.current) return;
          if (latest.current) setSyncError("同步失败，当前状态可能已过期。" + problem(e));
          else { setError(problem(e)); setPhase("error"); }
        } finally {
          if (mine === seq.current) reading.current = false;
        }
      }, [connect, sessionId, display, say]);

      useEffect(() => {
        alive.current = true;
        load();
        return () => { alive.current = false; seq.current++; window.clearTimeout(toastTimer.current); };
      }, [load]);

      useEffect(() => {
        if (phase !== "ready") return;
        const node = root.current;
        const sync = () => {
          if (document.visibilityState !== "hidden" && node?.getClientRects().length) load(true);
        };
        const observer = typeof IntersectionObserver === "function"
          ? new IntersectionObserver(entries => { if (entries.some(x => x.isIntersecting)) sync(); })
          : null;
        if (node) observer?.observe(node);
        window.addEventListener("focus", sync);
        document.addEventListener("visibilitychange", sync);
        const timer = window.setInterval(sync, 1500);
        return () => {
          observer?.disconnect();
          window.clearInterval(timer);
          window.removeEventListener("focus", sync);
          document.removeEventListener("visibilitychange", sync);
        };
      }, [load, phase]);

      // 成功后才清理对应输入、返回写作页。失败保留草稿和用户当前所在的位置。
      const run = useCallback(async (fn, msg, savedKey, success, reportOnly = false) => {
        if (writing.current) return;
        writing.current = true;
        reading.current = false;
        setBusy(true);
        setError(null);
        say(null);
        const mine = ++seq.current;
        try {
          const next = unwrap(await fn());
          if (!alive.current || mine !== seq.current) return;
          if (!reportOnly) display(next);
          if (savedKey) setDrafts(prev => withoutDraft(prev, savedKey));
          if (msg) say(msg);
          success?.(next);
        } catch (e) {
          if (alive.current && mine === seq.current) {
            setError(problem(e));
            setConfirm(null);
          }
        } finally {
          writing.current = false;
          if (alive.current) setBusy(false);
        }
      }, [say, display]);

      const T = THEMES.find(item => item.id === themeId) ?? THEMES[0];
      const rootProps = {
        className: "dna-panel", ref: root,
        style: { ...themeVars(T), "--danger": T.dark ? "#ffa79e" : "#99342e", colorScheme: T.dark ? "dark" : "light" },
        onKeyDown(e) {
          if (e.key === "Escape" && (paletteOpen || confirm)) {
            e.stopPropagation();
            setPaletteOpen(false);
            setConfirm(null);
          }
        },
      };
      const styles = h("style", null, CSS);
      if (phase === "loading") return h("div", rootProps, styles, div("scroll", "正在读取本会话的写作设置…"));
      if (phase === "error" || !state) {
        return h("div", rootProps, styles, div("scroll", div("block",
          label("pen", "成人写作"), h("div", { role: "alert", className: "alert" }, error ?? "加载失败"),
          h(Btn, { onClick: () => load() }, "重试"))));
      }

      const api = service.current;
      const blocked = state.blocked === true;
      const on = state.enabled === true && !blocked;
      const profiles = state.profiles ?? [];
      const editor = state.editor;
      const preview = state.preview;
      const staleProfile = editor && editor.revision !== state.profileRevision;
      const target = { profileId: state.profileId, expectedProfileRevision: editor?.revision, workspace: state.workspace };
      const setMode = patch => run(() => api.setMode(sessionId, patch),
        patch.tier ? "已选择 " + patch.tier : patch.enabled ? "已开启本会话" : "已关闭本会话");
      const choose = id => run(() => api.selectProfile(sessionId, { profileId: id, workspace: state.workspace,
        expectedProfileRevision: profiles.find(p => p.id === id)?.revision }),
        id ? "已更新本会话的档案" : "已取消选用");
      const refresh = () => load(false, true);
      const savedNotice = staleProfile && div("hint",
        `会话使用 r${state.profileRevision}，编辑区显示 r${editor.revision}。`,
        tab !== "learning" ? h(Btn, { kind: "quiet", onClick: () => { setHistoryOpen(true); navigate("learning"); } }, "对比版本") : null,
        h(Btn, { kind: "quiet", disabled: busy, onClick: () => choose(state.profileId) }, "采用新版"));

      // 草稿只留在当前面板内存中。换档案时分别保留，保存某一项不影响另一项。
      const draftKey = (id, field) => JSON.stringify([sessionId, state.workspace, id, field]);
      function fieldEditor(field) {
        const key = draftKey(state.profileId, field);
        const draft = drafts[key];
        const stored = editor?.[field] ?? "";
        const conflict = !!draft && draft.base !== stored && draft.text !== stored;
        const edit = (text, rebase = false) => {
          setDrafts(prev => {
            if (text === stored) return withoutDraft(prev, key);
            const base = rebase ? stored : prev[key]?.base ?? stored;
            return { ...prev, [key]: { text, base } };
          });
        };
        return {
          key, conflict, edit,
          input: { disabled: busy || !editor, value: draft?.text ?? stored, onChange: e => edit(e.target.value) },
          notice: draft ? h("div", { className: conflict ? "hint" : "note" },
            conflict ? h("div", null,
              h("div", null, "REVISION_CONFLICT · 该字段已有新版本。下方是已保存的内容，上方保留你的草稿。"),
              h("pre", { tabIndex: 0 }, stored || "（空）"),
              h(Btn, { disabled: busy, onClick: () => edit(draft.text, true) }, "保留草稿，稍后保存"),
            ) : "草稿未保存 ",
            h(Btn, { disabled: busy, onClick: () => edit(stored) }, "放弃草稿并载入已保存内容"),
          ) : null,
        };
      }
      const brief = fieldEditor("brief");
      const custom = fieldEditor("custom");
      const hasDraft = id => !!(drafts[draftKey(id, "brief")] || drafts[draftKey(id, "custom")]);
      const briefDraft = brief.input.value;
      const customDraft = custom.input.value;

      const danger = (key, action, warning, execute, disabled = false) => confirm === key
        ? div("alert", warning, div("row",
            h(Btn, { disabled: busy, onClick: () => setConfirm(null) }, "取消"),
            h(Btn, { kind: "danger", disabled: busy || disabled, onClick: execute }, "确认" + action)))
        : h(Btn, { kind: "danger", disabled: busy || disabled, onClick: () => setConfirm(key) }, action);

      const turn = state.turn ?? {};
      const setTurn = (action, msg, extra, done) => run(() => api.setTurn(sessionId, {
        ...target, turnRevision: turn.revision, action, ...extra,
      }), msg, null, done);

      function sceneBlock() {
        const queued = turn.pending || turn.active || turn.interrupted;
        const text = sceneDraft ?? turn.pending ?? "";
        const locked = busy || turn.running;
        const insert = (preset) => {
          const current = text.trim();
          if (!current || PRESETS.some(([, value]) => value === current)) setSceneDraft(preset);
          else if (current.length + preset.length + 1 <= 600) setSceneDraft(current + "\n" + preset);
          else say("加入预设后会超过 600 字符，请先精简。");
        };
        const summary = turn.active ? "使用中" : turn.pending ? "下轮生效" : turn.interrupted ? "已中断"
          : sceneDraft ? "草稿" : "仅用一次";
        return div("block",
          div("row between", label("pen", "本轮场景"),
            h(Btn, { kind: "quiet", "aria-expanded": sceneOpen, onClick: () => setSceneOpen(!sceneOpen) },
              sceneOpen ? "收起设置" : "场景预设与要求", icon(sceneOpen ? "down" : "right", 14))),
          queued ? div("hint", div("row between", h("b", null, summary), turn.pending || turn.interrupted
            ? h(Btn, { disabled: busy, onClick: () => setTurn("clear", "已清除本轮设置") }, turn.pending ? "撤回要求" : "丢弃") : null),
            h("pre", { tabIndex: 0 }, queued),
            turn.interrupted ? div("row", "不会自动重用。",
              h(Btn, { disabled: locked || !on, onClick: () => setTurn("retry", "已重新安排") }, "下轮重用")) : null)
            : !sceneOpen ? div("note", sceneDraft ? "草稿尚未生效，展开后可继续编辑。" : "日常、冲突、悬念等预设可改写，仅用一次。") : null,
          sceneOpen ? h(React.Fragment, null,
            div("presets", PRESETS.map(([name, value]) => h(Btn, { key: name, title: value, disabled: locked,
              "aria-pressed": text === value, onClick: () => insert(value) }, name))),
            h("textarea", { rows: 3, "aria-label": "本轮临时要求", placeholder: "例如，让两人在离港前和解，保留一处误会。",
              value: text, maxLength: 600, disabled: locked, onChange: e => setSceneDraft(e.target.value) }),
            div("note", locked && turn.running ? "生成中，结束后可设置下一轮。" : !on ? "开启本会话后可安排。"
              : "只随下一轮发送。结束后失效，宿主仍可能保留对话记录。关闭模式会清除安排。"),
            div("row between", div("note", text.length + " / 600"),
              sceneDraft !== null ? h(Btn, { kind: "quiet", disabled: busy, onClick: () => setSceneDraft(null) }, "放弃编辑") : null,
              h(Btn, { kind: "primary", disabled: locked || !on || !text.trim() || text.trim() === turn.pending,
                onClick: () => setTurn("arm", "已安排，下次生成时使用", { text }, () => {
                  setSceneDraft(null); setSceneOpen(false);
                }) }, turn.pending ? "更新本轮要求" : "仅下轮使用"))) : null,
          turn.checking || turn.result ? h(Btn, { kind: "quiet", onClick: () => { setReviewOpen(true); navigate("style"); } },
            turn.checking ? "本轮将检查文风" : "查看文风检查结果", icon("right", 14)) : null);
      }

      function versions() {
        const items = [editor, ...editor.history];
        const pinned = staleProfile && !items.some(v => v.revision === state.profileRevision);
        const selected = selectedRevision ?? (staleProfile ? state.profileRevision : editor.history[0]?.revision ?? editor.revision);
        const old = items.find(v => v.revision === selected) ??
          { revision: state.profileRevision, brief: state.profileBrief, custom: state.profileCustom, cached: true };
        const changed = [["brief", "写法简报"], ["custom", "作者要求"]].filter(([key]) => (old[key] || "") !== (editor[key] || ""));
        const previous = old.revision !== editor.revision;
        const locked = hasDraft(state.profileId) || old.cached;
        const use = action => run(() => api.useRevision(sessionId, {
          ...target, action, revision: old.revision, name: forkName,
        }), action === "fork" ? "已另存并选用新档案" : "已恢复为新版本", null, () => setHistoryOpen(false));
        return div("block",
          div("row between", label("book", editor.name + " · r" + editor.revision),
            h(Btn, { kind: "quiet", "aria-expanded": historyOpen, onClick: () => { setConfirm(null); setHistoryOpen(!historyOpen); } },
              "版本对比与另存", icon(historyOpen ? "down" : "right", 14))),
          savedNotice,
          historyOpen ? h(React.Fragment, null,
            div("note", "保留最近 8 个旧版。对照最新版 r" + editor.revision + "，可随时收起并保留现状。"),
            h("select", { "aria-label": "对比版本", disabled: busy, value: old.revision,
              onChange: e => { setSelectedRevision(Number(e.target.value)); setConfirm(null); } },
              items.map(v => h("option", { key: v.revision, value: v.revision }, "r" + v.revision +
                (v === editor ? " · 最新" : " · " + (v.updatedAt || "").slice(0, 10)) +
                (v.revision === state.profileRevision ? " · 本会话" : "") + (v.enabled ? "" : " · 停用"))),
              pinned ? h("option", { value: state.profileRevision }, "r" + state.profileRevision + " · 会话快照") : null),
            previous ? h(React.Fragment, null,
              !old.cached ? div("note", "样本字数 " + old.chars + " → " + (editor.style?.chars || 0) + " · " +
                (old.enabled ? "启用" : "停用") + " → " + (editor.enabled ? "启用" : "停用")) : null,
              changed.length ? changed.map(([key, title]) => h("div", { key },
                h("b", null, title), div("note", "r" + old.revision), h("pre", { tabIndex: 0 }, old[key] || "（空）"),
                div("note", "r" + editor.revision + " · 最新"), h("pre", { tabIndex: 0, className: "newer" }, editor[key] || "（空）")))
                : div("note", "简报和作者要求相同。"),
              old.cached ? div("hint", "旧样本统计已过期，仅能查看本会话保留的文案。") :
                danger("restore:" + state.profileId + ":" + old.revision + ":" + editor.revision, "恢复此版",
                  "将 r" + old.revision + " 的样本统计和文案恢复为新版本，保留当前启用状态及其他会话的快照。", () => use("restore"), locked))
              : div("note", "当前已选最新版，可以另存一份试写。"),
            hasDraft(state.profileId) ? div("hint", "恢复或另存前，请先保存或放弃简报和作者要求草稿。") : null,
            !old.cached ? h(React.Fragment, null,
              h("input", { "aria-label": "另存档案名", value: forkName, maxLength: 60, placeholder: "新档案名称（可选）",
                disabled: busy, onChange: e => setForkName(e.target.value) }),
              h(Btn, { kind: "primary", disabled: busy || locked, onClick: () => use("fork") }, "另存 r" + old.revision + " 并启用")) : null)
            : null);
      }

      function reportView(report, title, clear) {
        if (!report) return null;
        return div("block",
          div("row between", label("chart", title), h(Btn, { kind: "quiet", disabled: busy, onClick: clear }, "清除" + title)),
          report.error ? div("hint", report.error) : h(React.Fragment, null,
            div("note", "样本 → 本次 " + report.chars + " 字"),
            div("row between", h("b", null, "人称线索"), div("note", report.referencePerson + " → " + report.person)),
            div("series", report.rows.map(row => h("div", { key: row.key },
              div("row between", h("b", null, row.name), div("number", row.value + row.unit + " → " + row.actual + row.unit)),
              div("note", row.unreliable ? "引号不完整，暂不比较。" :
                (row.delta > 0 ? "+" : "") + row.delta + (row.unit === "%" ? " 个百分点" : " 字") +
                (row.advice ? " · " + row.advice : ""))))),
            report.uncertain ? div("hint", "样本或回复不足 200 字或 5 句，仅展示数值。") : null,
            report.warnings.length ? div("note", report.warnings.join(" ")) : null,
            div("note", "节奏随场景变化，差异只供改稿时参考。")));
      }

      function styleTab() {
        const stats = editor?.style;
        if (!stats) return div("block", label("chart", "文风学习"),
          div("note", "先导入一段有代表性的文字，查看句长、段落、对话和人称，再对照生成结果。"),
          h(Btn, { kind: "primary", onClick: () => navigate("learning", "paste") }, "去导入样本"));
        const hints = stats.hints.filter(([name]) => !omitted.includes(name)).map(([, text]) => text).join("");
        const checkNow = () => run(() => api.reviewText(sessionId, { ...target, text: reviewText }),
          "已在本地完成对照", null, next => { setManualReport(next.report); setReviewText(""); }, true);
        const checkReason = !on ? "开启本会话后可检查下一轮。" : staleProfile || !editor.enabled ?
          "采用最新已启用的档案后，才能检查下一轮。" : turn.running ? "当前生成结束后可安排。" : "";
        return h(React.Fragment, null,
          div("block", div("row between", label("chart", editor.name + " · r" + editor.revision),
            h(Btn, { kind: "quiet", "aria-expanded": reviewOpen, onClick: () => setReviewOpen(!reviewOpen) },
              "检查生成结果", icon(reviewOpen ? "down" : "right", 14))),
            savedNotice,
            !reviewOpen ? div("row between", div("note", stats.chars + " 字 · " + stats.sentences + " 句 · 覆盖 " + stats.coverage + "%"),
              turn.checking || turn.result ? h(Btn, { onClick: () => setReviewOpen(true) }, turn.checking ? "已安排检查" : "查看检查结果") : null)
            : h(React.Fragment, null,
              div("note", "只统计选中这一轮的最终回复。也可单独粘贴正文，本地对照后清空输入。"),
              turn.checking ? h(Btn, { disabled: busy, onClick: () => setTurn("cancelCheck", "已取消检查") }, "取消本轮检查")
                : h(Btn, { disabled: busy || !!checkReason, onClick: () => setTurn("check", "已安排检查下一轮回复") }, "检查下一轮回复"),
              !turn.checking && checkReason ? div("note", checkReason) : null,
              h("textarea", { rows: 3, "aria-label": "待检查片段", value: reviewText, disabled: busy,
                placeholder: "粘贴要对照的正文，最多 50000 字符", onChange: e => setReviewText(e.target.value) }),
              reviewText.length > 50000 ? div("alert", "请截取不超过 50000 字符的片段。") : null,
              h(Btn, { kind: "primary", disabled: busy || !reviewText.trim() || reviewText.length > 50000, onClick: checkNow }, "对照片段"))),
          reviewOpen ? h(React.Fragment, null,
            reportView(manualReport, "片段对照", () => setManualReport(null)),
            reportView(turn.result, "回复对照", () => setTurn("cancelCheck", "已清除结果"))) : null,
          div("block", label("levels", "样本文风"),
            div("series", stats.rows.map(row => {
              const max = row.unit === "%" ? 100 : Math.max(row.key === "avgSentenceLen" ? 50 : 200, Math.ceil(row.value));
              return h("div", { key: row.key }, div("row between", row.name, h("b", { className: "number" }, row.value + row.unit)),
                div("track", h("span", { style: { width: Math.min(100, row.value / max * 100) + "%" } })));
            })),
            div("row between", h("b", null, stats.person), div("note", "第一人称 " + stats.first + " · 第三人称 " + stats.third)),
            div("note", "人称按每千字的叙述代词次数估算。长句按 40 字及以上计。"),
            stats.warnings.length ? div("hint", stats.warnings.join(" ")) : null),
          div("block", label("pen", "选入简报"),
            div("choices", stats.hints.map(([name]) => h(Btn, { key: name, "aria-pressed": !omitted.includes(name),
              disabled: busy, onClick: () => setOmitted(prev => prev.includes(name) ? prev.filter(x => x !== name) : [...prev, name]) },
              omitted.includes(name) ? null : icon("check", 13), name))),
            h("pre", { tabIndex: 0 }, hints || "至少选一项。"),
            div("note", brief.notice ? "简报已有草稿，请先保存或放弃。" : "将选中内容作为新简报草稿。在档案页保存后生效。"),
            h(Btn, { kind: "primary", disabled: busy || !hints || !!brief.notice || hints === briefDraft,
              onClick: () => { brief.edit(hints); goBrief(); } }, "生成简报草稿"),
            brief.notice ? h(Btn, { onClick: goBrief }, "返回简报草稿") : null));
      }

      function goBrief() {
        navigate("learning");
        requestAnimationFrame(() => root.current?.querySelector('[aria-label="写法简报"]')?.focus());
      }

      function writingTab() {
        const count = preview.sections.filter(sec => sec.text).length;
        const active = preview.sections.filter(sec => sec.text && ["reference", "custom"].includes(sec.key));
        const mainAction = blocked
          ? h(Btn, { kind: "primary", disabled: busy || state.unsupported, onClick: () => navigate("consent") }, "阅读并确认", icon("right"))
          : h(Btn, { kind: on ? "" : "primary", role: "switch", "aria-checked": on, "aria-label": "本会话写作模式",
              disabled: busy, onClick: () => setMode({ enabled: !on }) }, icon("power"), on ? "关闭本会话模式" : "开启本会话模式");
        return h(React.Fragment, null,
          div("block hero", div("row between",
            h("div", null,
              h("strong", null, blocked ? (state.unsupported ? "请先升级插件" : state.consent.accepted ? "使用约定已更新" : "开启前，请先确认") : on ? "写作模式已开启" : "写作模式已关闭"),
              div("note", blocked ? (state.consent.accepted || state.unsupported ? state.blockReason : "阅读五条使用约定，确认后再手动开启。")
                : on ? "仅在本会话生效，下次生成使用当前设置。" : "可以先选档位和档案，开启后再发送给模型。")),
            mainAction)),
          div("block", div("row between", label("levels", "场景强度"), div("note", "仅影响叙事尺度")),
            h("div", { className: "tiers", role: "group", "aria-label": "场景强度" }, state.tiers.map(tier =>
              h(Btn, { key: tier, disabled: busy || blocked, title: TIER_DESC[tier], "aria-pressed": state.tier === tier,
                onClick: () => state.tier === tier ? say("已是当前档位") : setMode({ tier }) },
                h("b", null, tier), TIER_NAMES[tier]))),
            div("note", blocked ? "确认后可选择档位，所有档位均限 18+。" : TIER_DESC[state.tier] + "。仅限 18+。")),
          sceneBlock(),
          div("block", div("row between", label("book", "写作档案"),
            profiles.length ? h(Btn, { kind: "quiet", onClick: () => navigate("learning") }, "管理档案", icon("right", 13)) : div("note", "可选")),
            profiles.length || state.profileId
              ? h("select", { disabled: busy, "aria-label": "选用写作档案", value: state.profileId ?? "",
                  onChange: e => choose(e.target.value || null) },
                  h("option", { value: "" }, "不使用档案"),
                  state.profileId && !editor ? h("option", { value: state.profileId }, "无法读取当前档案") : null,
                  profiles.map(p => h("option", { key: p.id, value: p.id }, p.name + (p.enabled ? "" : "（已停用）"))))
              : h(React.Fragment, null, div("note", "从作品中提炼句长、对话和视角偏好，或直接写下这本书的要求。"),
                  div("row",
                    h(Btn, { onClick: () => navigate("learning", "paste") }, "导入样本"),
                    h(Btn, { onClick: () => navigate("learning", "manual") }, "手写要求"))),
            savedNotice,
            state.profileId && !editor ? div("hint", "找不到原档案。会话仍可能使用已保存的内容，可取消选用。") : null,
            editor && !editor.enabled ? div("hint", "档案已停用。到「档案」页启用后才会带上写法和要求。") : null,
            editor && editor.enabled ? div("note", on ? (active.length ? "本轮使用" + active.map(s => TITLES[s.key]).join("、") : "简报和要求均为空。")
              : "已选用，开启本会话后生效。") : null),
          h(Btn, { kind: "block row between", onClick: () => navigate("prompt") },
            label("lines", "下次生成"), div("row note", on ? `${count} 段 · ${preview.chars} 字符` : "不附加提示词", icon("right"))),
          hasDraft(state.profileId) ? div("hint", "当前档案有未保存的草稿，不会用于下次生成。") : null,
        );
      }

      function consentTab() {
        const clauses = state.consentClauses;
        const ready = clauses?.length === 5 && !!state.termsHash && !state.unsupported;
        return div("block",
          label("shield", "使用确认"),
          div("note", "确认记录保存在本机，只用于声明使用范围，无法核验身份或年龄。"),
          h("ol", null, clauses?.map((text, i) => h("li", { key: i }, text))),
          !ready ? div("alert", state.unsupported ? state.blockReason : "未读到完整条款，请刷新或更新宿主。")
          : blocked ? h(React.Fragment, null,
              state.consent.accepted ? div("hint", state.blockReason) : null,
              h("label", { className: "hint" }, h("input", { type: "checkbox", disabled: busy, checked, onChange: e => setChecked(e.target.checked) }),
                "我已阅读并同意以上五条，确认仅用于成年人的虚构文学创作。"),
              h(Btn, { kind: "primary", disabled: busy || !checked,
                onClick: () => run(() => api.setConsent(sessionId, { accepted: true, termsHash: state.termsHash }),
                  "已确认，写作模式仍关闭", null, () => navigate("writing")) }, "确认并返回写作"))
          : h(React.Fragment, null,
              div("note", "已确认 · " + (state.consent.acceptedAt ?? "")),
              danger("revoke", "撤销", "本机所有会话的写作模式都将关闭。档案保留，重新开启前需再次确认。",
                () => run(() => api.setConsent(sessionId, { accepted: false }), "已撤销，所有会话已关闭写作模式"))),
          div("note", `政策版本 ${state.policyVersion} · 状态修订 ${state.stateRevision}`));
      }

      function learningTab() {
        const manual = source === "manual";
        const value = inputs[source] ?? "";
        const paths = source === "paths" ? value.split(/\r?\n/).map(x => x.trim()).filter(Boolean) : [];
        const replace = !manual && overwrite && !!editor;
        const disabled = busy || !value.trim() || paths.length > 5 || (replace && hasDraft(state.profileId));
        const submit = () => {
          const options = {
            ...(replace ? target : { createNew: true, expectedProfileRevision: 0, workspace: state.workspace }),
            name: profileName.trim() || undefined,
          };
          return run(() => manual
            ? api.saveProfile(sessionId, { ...options, custom: value })
            : api.importSamples(sessionId, { ...options, ...(source === "paths" ? { paths } : { texts: [{ text: value }] }) }),
            manual ? "已新建并选用档案" : "已生成并选用写法简报", null, () => {
              setProfileName("");
              setInputs(prev => withoutDraft(prev, source));
              setOverwrite(false);
              navigate(manual ? "prompt" : "learning");
            });
        };
        return h(React.Fragment, null,
          editor ? versions() : null,
          div("block",
            label("book", replace ? "更新样本" : "新建写作档案"),
            div("choices", [["paths", "文件路径"], ["paste", "粘贴文本"], ["manual", "手写要求"]].map(([id, name]) =>
              h(Btn, { key: id, "aria-pressed": source === id, disabled: busy, onClick: () => { setSource(id); setOverwrite(false); } }, name))),
            div("note", manual ? "无需样本。直接写下视角、节奏或用词偏好，保存后可在「提示词」页修改。"
              : source === "paths" ? "每行一个 UTF-8 文件路径，支持相对工作区的路径。最多 5 份，合计 2 MiB。"
              : "粘贴一份你有权使用的样本，最多 2 MiB。只在本地统计，不保存样本原文。"),
            h("textarea", { key: source, rows: source === "paths" ? 2 : 4, value, disabled: busy,
              "aria-label": manual ? "手写档案要求" : source === "paths" ? "样本文件路径" : "样本文本",
              maxLength: manual ? 2000 : undefined,
              placeholder: manual ? "只用船长视角。冲突场景多用短句，少写解释。" : source === "paths" ? "正文\\第一章.txt" : "在此粘贴小说片段…",
              onChange: e => { const text = e.target.value; setInputs(prev => ({ ...prev, [source]: text })); } }),
            paths.length > 5 ? div("alert", "最多 5 个文件，请减少路径。") : null,
            h("input", { "aria-label": "档案名称", maxLength: 60, disabled: busy, value: profileName, onChange: e => setProfileName(e.target.value),
              placeholder: replace ? "留空保留档案原名" : "档案名（可选）" }),
            editor && !manual ? h("label", { className: "note" },
              h("input", { type: "checkbox", disabled: busy || hasDraft(state.profileId), checked: overwrite, onChange: e => setOverwrite(e.target.checked) }),
              `覆盖「${editor.name}」r${editor.revision} 的样本和简报，保留作者要求`) : null,
            div("note", "开启写作模式后，简报和作者要求会随提示词发给当前模型供应商。"),
            h(Btn, { kind: "primary", disabled, onClick: submit },
              manual ? "新建并选用" : replace ? "覆盖并启用档案" : "导入并分析")),
          editor ? div("block",
            div("row between", label("pen", "写法简报"), editor.style ? h(Btn, { kind: "quiet", onClick: () => navigate("style") }, "查看文风", icon("right", 14)) : null),
            div("note", `${editor.name} · r${editor.revision} · ${editor.enabled ? "档案已启用" : "档案已停用"}`),
            h("textarea", { rows: 6, "aria-label": "写法简报", maxLength: 600, placeholder: "描述句长、视角和对话习惯，避免粘贴原文。", ...brief.input }),
            brief.notice,
            div("row between", div("note", `${briefDraft.length} / 600`),
              div("row", editor.enabled ? danger("disable:" + state.profileId + ":" + editor.revision, "停用", "同一工作区中选用此档案的会话都将停止使用简报和作者要求，原文案会保留。",
                () => run(() => api.saveProfile(sessionId, { ...target, enabled: false }), "档案已停用")) : null,
                h(Btn, { kind: "primary", disabled: busy || brief.conflict || briefDraft.length > 600 || (editor.enabled && !brief.notice),
                  onClick: () => run(() => api.saveProfile(sessionId, { ...target,
                    ...(briefDraft === editor.brief ? {} : { brief: briefDraft }), enabled: true }), "简报已保存，档案已启用", brief.key) }, "保存并启用"))),
          ) : null,
          profiles.length ? div("block", label("book", "已有档案"),
            h("ul", { className: "list" }, profiles.map(p => {
              const current = p.id === state.profileId;
              return h("li", { key: p.id },
                div("row", h("b", null, p.name), current ? div("badge", "当前") : null),
                div("note", (p.sources ? `${p.chars} 字 · ${p.sources} 份样本` : "手写档案") +
                  ` · r${p.revision} · ${p.enabled ? "已启用" : "已停用"}` + (p.suggestedTier ? " · 建议 " + p.suggestedTier : "")),
                div("row", !current ? h(Btn, { disabled: busy, onClick: () => choose(p.id) }, "选用") : null,
                  danger("delete:" + p.id + ":" + p.revision, "删除", `永久删除「${p.name}」r${p.revision}？此工作区的所有会话将解除关联。`,
                    () => run(() => api.deleteProfile(sessionId, { profileId: p.id, expectedProfileRevision: p.revision,
                      workspace: state.workspace }), "已删除档案"), hasDraft(p.id))),
                hasDraft(p.id) ? div("note", "删除或覆盖前，请先保存或放弃此档案的草稿。") : null);
            }))) : null,
        );
      }

      function promptTab() {
        return h(React.Fragment, null,
          div("block",
            div("row between", label("lines", "下次生成的提示词"), h(Btn, { disabled: busy, onClick: refresh }, "刷新预览")),
            div("note", `${preview.chars} 字符 · 档位 ${state.tier} · ${on ? "已启用" : "未启用"}`),
            div("note", "只列出本插件提供的有效段落。未保存的草稿不会发送，宿主可能在历史中保留旧段落和失效通知。"),
            savedNotice,
            !on ? h(Btn, { onClick: () => navigate(blocked ? "consent" : "writing") }, blocked ? "阅读并确认" : "返回写作页开启模式") : null,
            div("sections", preview.sections.map(sec => {
              const expanded = openSection === sec.key;
              const id = uid + "-section-" + sec.key;
              const title = TITLES[sec.key] ?? sec.key;
              return h("div", { key: sec.key }, sec.text
                ? h(React.Fragment, null, h(Btn, { kind: "section", "aria-expanded": expanded, "aria-controls": id,
                    onClick: () => setOpenSection(expanded ? "" : sec.key) },
                    h("span", null, title), div("note", sec.text.length + " 字符"), icon(expanded ? "down" : "right", 14)),
                    h("div", { hidden: !expanded, id }, expanded ? h("pre", { tabIndex: 0 }, sec.text) : null,
                      div("note", sec.key + " · 顺序 " + sec.order)))
                : div("section note", h("span", null, title), on ? "未设置" : "未启用"));
            }))),
          div("block", label("pen", "作者自定义要求"),
            !editor ? h(React.Fragment, null, div("note", "要求保存在工作区档案中。可以直接新建，也可以选用已有档案。"),
              h(Btn, { onClick: () => navigate("learning", "manual") }, "手写要求或选用档案"))
            : h(React.Fragment, null,
                div("note", `编辑「${editor.name}」r${editor.revision}。保存会更新该档案，其他会话保留原快照。`),
                !editor.enabled ? div("hint", "档案已停用，保存要求后仍需到「档案」页启用。") : null,
                h("textarea", { "aria-label": "作者自定义要求", rows: 4, placeholder: "例如，减少心理独白，让对话保留方言。", maxLength: 2000, ...custom.input }),
                custom.notice,
                div("note", "作者要求会随提示词发送，始终遵守 18+ 边界和模型审核规则。"),
                div("row between", div("note", `${customDraft.length} / 2000`),
                  h(Btn, { kind: "primary", disabled: busy || custom.conflict || !custom.notice,
                    onClick: () => run(() => api.saveProfile(sessionId, { ...target, custom: customDraft }), "自定义要求已保存", custom.key) }, "保存要求")))),
        );
      }

      const dirty = { writing: sceneDraft, style: reviewText, learning: drafts[brief.key] || profileName || Object.values(inputs).some(Boolean), prompt: drafts[custom.key] };
      const page = { writing: writingTab, style: styleTab, consent: consentTab, learning: learningTab, prompt: promptTab }[tab];
      return h("div", rootProps, styles,
        div("bar",
          div("row",
            div("title", icon("pen", 18), "成人写作"),
            div("badge", busy ? "保存中…" : blocked ? "待确认" : on ? "已启用 " + state.tier : "已关闭"),
            h(Btn, { kind: "icon", title: "切换底色", "aria-label": "切换底色", "aria-expanded": paletteOpen,
              onClick: () => { setPaletteOpen(v => !v); scroller.current.scrollTop = 0; } }, icon("palette", 18)),
            h(Btn, { kind: "icon", disabled: busy, title: "刷新", "aria-label": "刷新", onClick: refresh }, icon("refresh", 18))),
          h("div", { className: "nav", role: "tablist", "aria-label": "成人写作" },
            TABS.map(([id, text, mark], index) => h(Btn, { key: id, role: "tab", id: uid + id,
              "aria-label": text, "aria-description": dirty[id] ? "有未保存的草稿" : undefined,
              "aria-selected": tab === id, "aria-controls": uid + "-page", tabIndex: tab === id ? 0 : -1,
              onClick: () => navigate(id), onKeyDown: e => tabKey(e, index) },
              icon(mark, 15), text, dirty[id] ? h("span", { className: "dirty", "aria-hidden": true, title: "有未保存的草稿" }) : null))),
        ),
        h("div", { className: "scroll", ref: scroller },
          div("page",
            paletteOpen ? div("block", div("row between", label("palette", "面板底色"), div("note", T.label)),
              div("palette", THEMES.map(item => h(Btn, { key: item.id, "aria-pressed": item.id === themeId,
                onClick: () => { setThemeId(item.id); saveThemeId(item.id); setPaletteOpen(false); },
                style: { color: item.ink, background: item.card, borderColor: item.id === themeId ? item.accent : item.line } },
                h("span", { className: "swatch", style: { background: item.accent } }), item.label)))) : null,
            state.stateError ? div("hint", "读取状态时出现告警：" + state.stateError) : null,
            h("div", { className: "page", id: uid + "-page", role: "tabpanel", "aria-labelledby": uid + tab }, page()))),
        syncError || error ? h("div", { role: "alert", className: "alert", style: { maxHeight: "30%", overflow: "auto" } },
          error || syncError, h(Btn, { kind: "quiet", disabled: busy, onClick: refresh }, "重新读取")) : null,
        toast ? h("div", { className: "toast", role: "status" }, toast) : null,
      );
    }

    /* ---------- 会话标题栏入口 ---------- */
    function OpenButton({ open }) {
      const [failed, setFailed] = useState(false);
      const [hover, setHover] = useState(false);
      return h("button", {
        type: "button", title: failed ? "面板打开失败，请重试或从右侧栏打开" : "打开成人写作面板",
        style: {
          display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0, whiteSpace: "nowrap",
          border: "1px solid color-mix(in srgb,currentColor 20%,transparent)",
          background: hover ? "color-mix(in srgb,currentColor 10%,transparent)" : "transparent",
          color: "inherit", borderRadius: 8, padding: "4px 9px", fontSize: 12, minHeight: 30, cursor: "pointer",
        },
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        async onClick() {
          try { await open(); setFailed(false); } catch { setFailed(true); }
        },
      }, icon("pen", 15), failed ? "重试打开" : "成人写作");
    }

    return {
      inject: ["slots", "remote"],
      async apply(ctx) {
        let mounting;
        const connect = async () => {
          const current = ctx.get("remote.adultPanel");
          if (current) return current;
          if (!mounting) {
            mounting = Promise.resolve().then(() => ctx.remote.$mount(REMOTE)).then(dispose => {
              if (typeof dispose === "function") ctx.effect(() => () => dispose());
              return ctx.get("remote.adultPanel");
            }).finally(() => { mounting = null; });
          }
          return mounting;
        };
        try { await connect(); } catch (e) { console.error("[novel-adult] remote mount 失败", e); }

        const seat = ctx.inject(["sidebarRightTabs", "sidebarRight"], (scoped) => {
          const tabs = scoped.get("sidebarRightTabs");
          const right = scoped.get("sidebarRight");
          if (!tabs || !right) return null;
          scoped.effect(() => tabs.register({
            id: TAB_ID, kind: TAB_KIND, priority: "extension", keepMounted: true,
            title: () => "成人写作",
            guide: [{ id: TAB_ID, order: 22, title: () => "成人写作", description: () => "调整本会话强度、学习文风与预览提示词" }],
          }), "novel-adult: tab type");
          scoped.effect(() => scoped.slots.inject("sidebar.right.pane.tab", () => scoped.slots.register(
            { name: "sidebar.right.pane.tab", key: TAB_ID, inject: (sessionId) => ({ sessionId, connect }) }, Panel,
          )), "novel-adult: tab body");
          scoped.effect(() => scoped.slots.inject("conversation.session.header.utilities", () => scoped.slots.register(
            {
              name: "conversation.session.header.utilities", id: "dsh-novel-adult-open", order: 38,
              inject: () => ({ open: () => right.openTab(TAB_KIND) }),
            }, OpenButton,
          )), "novel-adult: header button");
          return null;
        });
        ctx.effect(() => () => { try { seat?.(); } catch { /* gone */ } });
      },
    };
  },
});
