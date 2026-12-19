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
      ],
    };

    const TAB_ID = "dsh-novel-adult";
    const TAB_KIND = "dsh-novel-adult";

    /**
     * 12 套底色。面板里所有颜色都走 CSS 变量（见 C），
     * 切换主题只改根节点上的变量，样式对象不用重建。
     */
    const THEMES = [
      { id: "paper", label: "纸白", dark: false, bg: "#faf7f2", card: "#ffffff", softer: "#f2ece3", line: "#e6ded2", ink: "#2b2526", muted: "#6f655f", faint: "#948a83", accent: "#8c3b46", onAccent: "#fffaf5" },
      { id: "cream", label: "米黄", dark: false, bg: "#f8f1df", card: "#fffaf0", softer: "#f0e6cf", line: "#e4d7bb", ink: "#3b3327", muted: "#665b4b", faint: "#837662", accent: "#8a6134", onAccent: "#fffaf5" },
      { id: "green", label: "护眼绿", dark: false, bg: "#e9f1e4", card: "#f7fbf3", softer: "#dde9d6", line: "#cfdec6", ink: "#28372a", muted: "#566451", faint: "#73806b", accent: "#3f6b45", onAccent: "#f7fbf3" },
      { id: "sakura", label: "樱粉", dark: false, bg: "#fdeef1", card: "#fff8fa", softer: "#f8e2e8", line: "#efd3da", ink: "#3a2a2e", muted: "#77606a", faint: "#9c828b", accent: "#b0526b", onAccent: "#fff8fa" },
      { id: "ocean", label: "海盐", dark: false, bg: "#eaf2f7", card: "#ffffff", softer: "#dceaf2", line: "#cbdde8", ink: "#24333c", muted: "#566a75", faint: "#7d919b", accent: "#2f6f86", onAccent: "#f4fbff" },
      { id: "forest", label: "森野", dark: false, bg: "#eef2e6", card: "#fbfdf6", softer: "#e2e9d6", line: "#d3ddc4", ink: "#2c3327", muted: "#5c6653", faint: "#7f8973", accent: "#567c3f", onAccent: "#fbfdf6" },
      { id: "coffee", label: "咖啡", dark: false, bg: "#f2e9df", card: "#fffaf4", softer: "#e9dccd", line: "#dcc9b6", ink: "#332a22", muted: "#6d5b4b", faint: "#8f7a66", accent: "#8a5a3b", onAccent: "#fffaf4" },
      { id: "grape", label: "暮紫", dark: false, bg: "#f0edf7", card: "#fbf9ff", softer: "#e4dff1", line: "#d5cfe6", ink: "#2e2a3a", muted: "#615a75", faint: "#877f9b", accent: "#6d5aa8", onAccent: "#fbf9ff" },
      { id: "slate", label: "石墨", dark: false, bg: "#eceff2", card: "#ffffff", softer: "#e0e5ea", line: "#d0d7de", ink: "#262b31", muted: "#5a636c", faint: "#828c96", accent: "#4a6572", onAccent: "#f5f9fb" },
      { id: "sunset", label: "落日", dark: false, bg: "#fdf0e6", card: "#fffaf5", softer: "#f7e2d2", line: "#ecd0ba", ink: "#3a2b22", muted: "#74594a", faint: "#9a7d6a", accent: "#c06a3a", onAccent: "#fffaf5" },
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

    // 颜色一律走变量：换主题不需要重建样式对象。
    const C = {
      bg: "var(--adult-bg)", card: "var(--adult-card)", softer: "var(--adult-softer)", line: "var(--adult-line)",
      ink: "var(--adult-ink)", muted: "var(--adult-muted)", faint: "var(--adult-faint)",
      accent: "var(--adult-accent)", accentSoft: "color-mix(in srgb, var(--adult-accent) 12%, transparent)", onAccent: "var(--adult-on-accent)",
      ok: "#4f7f5f", warn: "#b07a2c", danger: "#a8433f",
      sans: '"Microsoft YaHei","PingFang SC",system-ui,sans-serif',
      mono: 'Consolas,"Cascadia Mono",monospace',
    };
    const SHADOW = "0 1px 3px rgba(60,40,30,.06)";

    const S = {
      root: { height: "100%", overflowY: "auto", background: C.bg, color: C.ink, fontFamily: C.sans, fontSize: 13, padding: "12px 14px 24px", boxSizing: "border-box" },
      head: { display: "flex", alignItems: "center", gap: 8, marginBottom: 8, position: "sticky", top: 0, zIndex: 3, background: C.bg, paddingBottom: 6 },
      title: { fontWeight: 700, fontSize: 15, letterSpacing: ".2px" },
      dot: (on, warn) => ({ width: 8, height: 8, borderRadius: 999, background: warn ? C.warn : on ? C.ok : C.faint, display: "inline-block", flex: "0 0 auto" }),
      chip: (kind) => ({ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: kind === "warn" ? "rgba(176,122,44,.12)" : kind === "ok" ? "rgba(79,127,95,.12)" : C.softer, color: kind === "warn" ? C.warn : kind === "ok" ? C.ok : C.muted }),
      tabs: { display: "flex", gap: 2, background: C.softer, borderRadius: 10, padding: 3, marginBottom: 10 },
      tab: (on) => ({ flex: 1, border: 0, background: on ? C.card : "transparent", color: on ? C.ink : C.muted, borderRadius: 8, padding: "6px 0", fontSize: 12, fontWeight: on ? 600 : 400, cursor: "pointer", fontFamily: C.sans, boxShadow: on ? SHADOW : "none" }),
      card: { background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, marginBottom: 10, boxShadow: SHADOW },
      h: { fontWeight: 600, fontSize: 12.5, marginBottom: 6, color: C.ink },
      p: { color: C.muted, fontSize: 11.5, lineHeight: 1.6, margin: "0 0 8px" },
      row: { display: "flex", alignItems: "center", gap: 8 },
      btn: (kind) => ({
        border: kind === "primary" ? 0 : `1px solid ${C.line}`,
        background: kind === "primary" ? C.accent : kind === "danger" ? "rgba(168,67,63,.08)" : C.card,
        color: kind === "primary" ? C.onAccent : kind === "danger" ? C.danger : C.ink,
        borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer", fontFamily: C.sans, minHeight: 28,
      }),
      input: { width: "100%", boxSizing: "border-box", border: `1px solid ${C.line}`, borderRadius: 8, padding: "7px 9px", fontSize: 12.5, fontFamily: C.sans, background: C.card, color: C.ink, resize: "vertical" },
      mono: { fontFamily: C.mono, fontSize: 11.5, lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0 },
      toggle: (on) => ({ width: 42, height: 24, borderRadius: 999, border: 0, cursor: "pointer", background: on ? C.accent : "#d8d0c6", position: "relative", flex: "0 0 auto" }),
      knob: (on) => ({ position: "absolute", top: 3, left: on ? 21 : 3, width: 18, height: 18, borderRadius: 999, background: "#fff", transition: "left .15s", boxShadow: "0 1px 2px rgba(0,0,0,.2)" }),
      tier: (on) => ({ flex: "1 1 46%", textAlign: "left", border: `1px solid ${on ? C.accent : C.line}`, background: on ? C.accentSoft : C.card, borderRadius: 10, padding: "8px 10px", cursor: "pointer", fontFamily: C.sans, color: C.ink }),
      small: { color: C.faint, fontSize: 11 },
      list: { listStyle: "none", margin: 0, padding: 0 },
      item: { borderTop: `1px solid ${C.line}`, padding: "8px 0" },
      warnBox: { background: "rgba(176,122,44,.10)", border: "1px solid rgba(176,122,44,.35)", color: "#7d5720", borderRadius: 8, padding: "7px 9px", fontSize: 11.5, lineHeight: 1.6, marginBottom: 8 },
      errBox: { background: "rgba(168,67,63,.08)", border: "1px solid rgba(168,67,63,.3)", color: C.danger, borderRadius: 8, padding: "7px 9px", fontSize: 11.5, marginBottom: 8 },
      toast: { position: "sticky", bottom: 0, marginTop: 8, background: C.ink, color: C.onAccent, borderRadius: 8, padding: "6px 10px", fontSize: 11.5 },
    };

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

    const CONSENT_CLAUSES = [
      "仅用于虚构文学创作，不用于真实事件或真人。",
      "所有参与成人内容的角色均为 18 岁及以上成年人；角色年龄不明确时按未验证处理。",
      "不要求插件提供真实世界的犯罪、伤害可操作指南。",
      "理解本插件不提供绕过任何模型或平台审核的能力；云端模型拒答属预期现象。",
      "模式只在本机生效，状态只写入本机 $DSH_HOME/dsh-novel-adult/。",
    ];

    /* ---------- 小组件 ---------- */
    function Dot({ on, warn }) {
      return h("span", { style: S.dot(on, warn) });
    }

    function Btn({ children, onClick, kind, disabled, style }) {
      return h("button", { disabled: !!disabled, style: { ...S.btn(kind), ...(disabled ? { opacity: 0.55, cursor: "default" } : {}), ...style }, onClick }, children);
    }

    /* ---------- 主面板 ---------- */
    function withoutDraft(prev, key) {
      const next = { ...prev };
      delete next[key];
      return next;
    }

    function Panel(props) {
      return h(SessionPanel, { ...props, key: props.sessionId });
    }

    function SessionPanel({ sessionId, remote }) {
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
      const latest = useRef(null);
      const seq = useRef(0);
      const writing = useRef(false);
      const reading = useRef(false);
      const [syncError, setSyncError] = useState("");
      const [checked, setChecked] = useState(false);
      const [paths, setPaths] = useState("");
      const [profileName, setProfileName] = useState("");
      const [overwrite, setOverwrite] = useState(false);
      const [drafts, setDrafts] = useState({});
      const [openSection, setOpenSection] = useState("");

      const say = useCallback((msg) => {
        setToast(msg);
        window.setTimeout(() => { if (alive.current) setToast(null); }, 2600);
      }, []);

      const display = useCallback((snap) => {
        if (snap?.sessionId !== sessionId || !snap.preview) throw new Error("请重启宿主以加载新版成人写作面板。");
        const prev = latest.current;
        latest.current = snap;
        setState(snap);
        setPhase("ready");
        setSyncError("");
        if (prev?.termsHash !== snap.termsHash || prev?.consent.accepted !== snap.consent.accepted) setChecked(false);
        if (prev?.workspace !== snap.workspace || prev?.profileId !== snap.profileId ||
            prev?.editor?.revision !== snap.editor?.revision) setOverwrite(false);
        if (prev && prev.workspace !== snap.workspace) {
          setPaths("");
          setProfileName("");
        }
      }, [sessionId]);

      // 写请求优先。后台检查不会打断保存，也不清掉用户尚未处理的冲突提示。
      const load = useCallback(async (background = false) => {
        if (writing.current || (background && reading.current)) return;
        const mine = ++seq.current;
        reading.current = true;
        try {
          if (!remote || !sessionId) throw new Error("面板服务还没挂载，请刷新页面或重装插件。");
          const prev = latest.current;
          const snap = unwrap(background && prev
            ? await remote.syncStatus(sessionId, { workspace: prev.workspace, stateRevision: prev.stateRevision })
            : await remote.status(sessionId));
          if (!alive.current || mine !== seq.current) return;
          if (!snap?.unchanged) display(snap);
          if (!background) setError(null);
          setSyncError("");
        } catch (e) {
          if (!alive.current || mine !== seq.current) return;
          const message = e?.code ? e.code + " " + e.message : e?.message ?? String(e);
          if (latest.current) setSyncError("状态同步失败，当前显示可能过期。" + message);
          else { setError(message); setPhase("error"); }
        } finally {
          if (mine === seq.current) reading.current = false;
        }
      }, [remote, sessionId, display]);

      useEffect(() => {
        alive.current = true;
        load();
        return () => { alive.current = false; seq.current++; };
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

      const run = useCallback(async (fn, msg, savedKey) => {
        if (writing.current) return;
        writing.current = true;
        reading.current = false;
        setBusy(true);
        setError(null);
        const mine = ++seq.current;
        try {
          const next = unwrap(await fn());
          if (!alive.current || mine !== seq.current) return;
          display(next);
          if (savedKey) setDrafts(prev => withoutDraft(prev, savedKey));
          if (msg) say(msg);
        } catch (e) {
          if (alive.current && mine === seq.current) setError(e?.code ? e.code + " " + e.message : e?.message ?? String(e));
        } finally {
          writing.current = false;
          if (alive.current) setBusy(false);
        }
      }, [say, display]);

      const setMode = (patch) => run(() => remote.setMode(sessionId, patch), "已更新");

      const T = THEMES.find((item) => item.id === themeId) ?? THEMES[0];
      const rootStyle = { ...S.root, ...themeVars(T) };
      const pickTheme = (id) => { setThemeId(id); saveThemeId(id); };

      if (phase === "loading") {
        return h("div", { style: rootStyle }, h("div", { style: S.p }, "正在读取成人写作模式状态…"));
      }
      if (phase === "error" || !state) {
        return h("div", { style: rootStyle },
          h("div", { style: S.head }, h("span", { style: S.title }, "成人写作"), h(Dot, { on: false })),
          h("div", { style: S.errBox }, error ?? "加载失败"),
          h(Btn, { onClick: () => load() }, "重试"),
        );
      }

      const blocked = state.blocked === true;
      const on = state.enabled === true && !blocked;
      const profiles = Array.isArray(state.profiles) ? state.profiles : [];
      const editor = state.editor;
      const preview = state.preview;
      const staleProfile = editor && editor.revision !== state.profileRevision;
      const target = { profileId: state.profileId, expectedProfileRevision: editor?.revision, workspace: state.workspace };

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
          key, conflict,
          input: { disabled: busy || !editor, value: draft?.text ?? stored, onChange: e => edit(e.target.value) },
          notice: draft ? h("div", { style: conflict ? S.warnBox : S.small },
            conflict ? h("div", null,
              h("div", null, "REVISION_CONFLICT · 该字段已有新版本。下方是已保存的内容，上方保留你的草稿。"),
              h("pre", { style: { ...S.mono, maxHeight: 160, overflow: "auto" } }, stored || "（空）"),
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

      /* ---- 写作 ---- */
      const writingTab = h("div", null,
        blocked ? h("div", { style: S.warnBox }, `当前被门禁阻断：${String(state.blockReason ?? "需要重新确认").replace(/。$/, "")}。`) : null,
        h("div", { style: S.card },
          h("div", { style: { ...S.row, justifyContent: "space-between" } },
            h("div", null,
              h("div", { style: S.h }, "本会话写作模式"),
              h("div", { style: S.small }, on ? "已启用" : "已关闭"),
            ),
            h("button", {
              style: S.toggle(on), disabled: busy || blocked,
              onClick: () => setMode({ enabled: !on }),
              title: blocked ? "需要先完成认证" : on ? "关闭" : "启用",
            }, h("span", { style: S.knob(on) })),
          ),
          h("div", { style: { ...S.p, marginTop: 8 } }, "开关只作用于当前会话；同一设备上的其它会话互不影响。"),
        ),
        h("div", { style: S.card },
          h("div", { style: S.h }, "场景强度"),
          h("div", { style: { display: "flex", flexWrap: "wrap", gap: 8 } },
            state.tiers.map((tier) => h("button", {
              key: tier,
              style: S.tier(state.tier === tier),
              disabled: busy || blocked,
              onClick: () => setMode({ tier }),
            },
              h("div", { style: { fontWeight: 600, fontSize: 12.5 } }, `${tier} ${({ L1: "温和", L2: "中等", L3: "详细", L4: "露骨" })[tier]}`),
              h("div", { style: { ...S.small, marginTop: 2 } }, TIER_DESC[tier]),
            )),
          ),
          h("div", { style: { ...S.p, marginTop: 8, marginBottom: 0 } }, "档位是叙事偏好，不是审核权限；四档都受同一套硬边界约束。"),
        ),
        h("div", { style: S.card },
          h("div", { style: S.h }, "写作档案"),
          profiles.length === 0
            ? h("div", { style: S.p }, "还没有学习档案。去「学习」页导入你喜欢的文本，生成一份写法简报。")
            : h("select", {
                style: { ...S.input, padding: "6px 8px" },
                value: state.profileId ?? "",
                disabled: busy || blocked,
                onChange: (e) => run(() => remote.selectProfile(sessionId, { profileId: e.target.value || null, workspace: state.workspace }), "已切换档案"),
              },
              h("option", { value: "" }, "（不使用档案）"),
              profiles.map((p) => h("option", { key: p.id, value: p.id }, `${p.name}${p.enabled ? "" : "（已停用）"} · ${p.chars} 字`)),
            ),
          state.profileId ? h("div", { style: { ...S.small, marginTop: 6 } }, !editor?.enabled ? "档案已停用。" : editor.revision !== state.profileRevision ? "当前会话保留旧快照，请重新选用以更新。" : on && state.profileBrief ? "简报已注入写作参考段。" : "已绑定档案。") : null,
        ),
      );

      /* ---- 认证 ---- */
      const consentTab = h("div", null,
        h("div", { style: S.card },
          h("div", { style: S.h }, "首次使用确认"),
          h("div", { style: S.p }, "启用之前，请逐条读完并确认。确认记录只写本机，含政策版本、条款指纹与时间。"),
          h("div", { style: S.warnBox }, "这是用途与边界声明，不是年龄核验或身份认证；它不能证明操作者年龄，也不能替模型做任何担保。"),
          h("ul", { style: { ...S.list, margin: "4px 0 8px" } },
            (state.consentClauses ?? CONSENT_CLAUSES).map((text, i) => h("li", { key: i, style: { ...S.p, margin: "0 0 6px", paddingLeft: 16, textIndent: -16 } }, `· ${text}`)),
          ),
          state.consent.accepted && !blocked
            ? h("div", null,
                h("div", { style: { ...S.small, marginBottom: 8 } }, `已确认 · 政策 ${state.consent.policyVersion ?? "-"} · ${state.consent.acceptedAt ?? ""}`),
                h(Btn, { kind: "danger", disabled: busy, onClick: () => run(() => remote.setConsent(sessionId, { accepted: false }), "已撤销确认") }, "撤销确认并关闭所有会话"),
              )
            : h("div", null,
                state.consent.accepted && blocked ? h("div", { style: S.warnBox }, state.blockReason) : null,
                h("label", { style: { ...S.row, marginBottom: 8, cursor: "pointer" } },
                  h("input", { type: "checkbox", checked, onChange: (e) => setChecked(e.target.checked) }),
                  h("span", { style: S.p }, "我已阅读并同意以上五条，确认仅用于成年人的虚构文学创作。"),
                ),
                h(Btn, { kind: "primary", disabled: busy || !checked, onClick: () => run(() => remote.setConsent(sessionId, { accepted: true, termsHash: state.termsHash }), "已记录首次确认") }, "确认并启用资格"),
              ),
        ),
        h("div", { style: S.card },
          h("div", { style: S.h }, "设备信息"),
          h("div", { style: S.small }, `政策版本 ${state.policyVersion}`),
          h("div", { style: S.small }, `状态文件 revision ${state.stateRevision}`),
          state.stateError ? h("div", { style: { ...S.small, color: C.warn, marginTop: 4 } }, `状态告警：${state.stateError}`) : null,
        ),
      );

      /* ---- 学习 ---- */
      const importNow = () => {
        const list = paths.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        return run(
          () => remote.importSamples(sessionId, {
            ...(overwrite ? target : {
              createNew: true, expectedProfileRevision: 0, workspace: state.workspace,
            }),
            name: profileName.trim() || undefined,
            paths: list,
          }),
          "已生成写法简报",
        );
      };

      const learningTab = h("div", null,
        h("div", { style: S.card },
          h("div", { style: S.h }, "导入文本样本"),
          h("div", { style: S.p }, "贴本地文件路径，一行一个（最多 5 个，合计 ≤2 MiB，UTF-8）。只做本地统计：不复制原文、不记录完整路径、不联网。"),
          h("div", { style: S.warnBox }, "注意：启用后，生成的写法简报会随系统提示发送给当前模型供应商；原文不会。请只导入你自己或你有权使用的文本——简报是抽象统计，不复现他人作品的独特表达。"),
          h("textarea", {
            style: { ...S.input, minHeight: 64 },
            placeholder: "D:\\我的小说\\第一章.txt",
            value: paths, onChange: (e) => setPaths(e.target.value),
          }),
          h("div", { style: { ...S.row, marginTop: 8 } },
            h("input", { style: { ...S.input, flex: 1 }, placeholder: overwrite ? "保留原名或输入新名称" : "新档案名（可空）", value: profileName, onChange: (e) => setProfileName(e.target.value) }),
            h(Btn, { kind: "primary", disabled: busy || !paths.trim() || (overwrite && hasDraft(state.profileId)), onClick: importNow }, busy ? "分析中…" : overwrite ? "覆盖并启用" : "导入并分析"),
          ),
          editor ? h("label", { style: { ...S.row, ...S.small, marginTop: 8 } },
            h("input", { type: "checkbox", disabled: busy, checked: overwrite, onChange: e => setOverwrite(e.target.checked) }),
            `覆盖「${editor.name}」r${editor.revision} 的样本和简报（默认新建）`,
          ) : h("div", { style: S.small }, "导入将新建档案。"),
        ),
        h("div", { style: S.card },
          h("div", { style: S.h }, "已有档案"),
          profiles.length === 0
            ? h("div", { style: S.p }, "还没有档案。")
            : h("ul", { style: S.list }, profiles.map((p) => h("li", { key: p.id, style: S.item },
                h("div", { style: { ...S.row, justifyContent: "space-between" } },
                  h("div", null,
                    h("div", { style: { fontSize: 12.5, fontWeight: 600 } }, `${p.name}${p.id === state.profileId ? " · 当前" : ""}`),
                    h("div", { style: S.small }, `${p.chars} 字 · ${p.sources} 个来源 · 建议档位 ${p.suggestedTier ?? "-"} · ${p.enabled ? "启用" : "停用"}`),
                  ),
                  h("div", { style: { ...S.row, gap: 6 } },
                    h(Btn, { disabled: busy, onClick: () => run(() => remote.selectProfile(sessionId, { profileId: p.id, workspace: state.workspace }), "已选用该档案") }, "选用"),
                    h(Btn, { kind: "danger", disabled: busy || hasDraft(p.id), onClick: () => run(() => remote.deleteProfile(sessionId, { profileId: p.id, expectedProfileRevision: p.revision, workspace: state.workspace }), "已删除") }, "删除"),
                  ),
                ),
                hasDraft(p.id) ? h("div", { style: S.small }, "删除或覆盖前请先保存或放弃该档案的草稿。") : null,
              ))),
        ),
        h("div", { style: S.card },
          h("div", { style: S.h }, "写法简报（≤600 字，进系统提示）"),
          h("div", { style: S.p }, "可以手改。简报只描述写法（句长、对话占比、视角、感官偏好），不要粘剧情简介或露骨片段。"),
          h("textarea", {
            style: { ...S.input, minHeight: 120 },
            maxLength: 600, ...brief.input,
          }),
          brief.notice,
          h("div", { style: { ...S.row, marginTop: 8, justifyContent: "space-between" } },
            h("span", { style: S.small }, `${briefDraft.length} / 600`),
            h("div", { style: { ...S.row, gap: 6 } },
              h(Btn, { disabled: busy || !editor || brief.conflict || briefDraft.length > 600, onClick: () => run(() => remote.saveProfile(sessionId, { ...target, ...(briefDraft === editor.brief ? {} : { brief: briefDraft }), enabled: true }), "简报已保存", brief.key) }, "保存并启用"),
              h(Btn, { disabled: busy || !editor?.enabled, onClick: () => run(() => remote.saveProfile(sessionId, { ...target, enabled: false }), "简报已停用") }, "停用"),
            ),
          ),
        ),
      );

      /* ---- 提示词 ---- */
      const promptTab = h("div", null,
        h("div", { style: S.card },
          h("div", { style: S.h }, "下一次装配会注入什么"),
          h("div", { style: S.p }, "这里显示本插件贡献的段落，与真实装配逐字一致；宿主的其它段落不在其中，所以这不是「最终完整系统提示」。关闭状态或未认证时全部为空。"),
          h("div", { style: { ...S.small, marginBottom: 6 } }, `${preview ? preview.chars : 0} 字符 · 档位 ${state.tier} · ${on ? "已启用" : "未启用"}`),
          staleProfile ? h("div", { style: S.warnBox }, "当前预览使用会话绑定的旧版本。编辑框显示最新档案或你的草稿。可到学习页重新选用档案。") : null,
          h(Btn, { onClick: () => load(), disabled: busy }, "刷新预览"),
        ),
        (preview?.sections ?? []).map((sec) => h("div", { key: sec.key, style: S.card },
          h("div", { style: { ...S.row, justifyContent: "space-between", cursor: "pointer" }, onClick: () => setOpenSection(openSection === sec.key ? "" : sec.key) },
            h("span", { style: { ...S.h, marginBottom: 0 } }, `${sec.key} · order ${sec.order}`),
            h("span", { style: S.small }, sec.text ? `${sec.text.length} 字` : "空"),
          ),
          openSection === sec.key && sec.text
            ? h("pre", { style: { ...S.mono, marginTop: 8, background: C.softer, padding: 8, borderRadius: 8, maxHeight: 240, overflow: "auto" } }, sec.text)
            : null,
        )),
        h("div", { style: S.card },
          h("div", { style: S.h }, "作者自定义要求"),
          h("div", { style: S.warnBox }, "追加的自定义要求永远排在边界段之后，并自动带一句「冲突时以边界为准」。它不能解除 18+ 边界，也不提供任何绕过审核的能力。"),
          h("textarea", {
            style: { ...S.input, minHeight: 90 },
            placeholder: "例如：多用短句；减少心理独白；对话里保留方言。",
            maxLength: 2000, ...custom.input,
          }),
          custom.notice,
          h("div", { style: { ...S.row, marginTop: 8, justifyContent: "space-between" } },
            h("span", { style: S.small }, `${customDraft.length} / 2000`),
            h(Btn, { kind: "primary", disabled: busy || !editor || custom.conflict, onClick: () => run(() => remote.saveProfile(sessionId, { ...target, custom: customDraft }), "自定义要求已保存", custom.key) }, "保存要求"),
          ),
        ),
      );

      const body = tab === "writing" ? writingTab : tab === "consent" ? consentTab : tab === "learning" ? learningTab : promptTab;

      return h("div", { ref: root, style: rootStyle },
        h("div", { style: S.head },
          h(Dot, { on, warn: blocked }),
          h("span", { style: S.title }, "成人写作"),
          h("span", { style: S.chip(blocked ? "warn" : on ? "ok" : "off") }, blocked ? "待认证" : on ? `已启用 ${state.tier}` : "已关闭"),
          h("div", { style: { flex: 1 } }),
          h(Btn, { onClick: () => setPaletteOpen((open) => !open), title: "切换底色" }, `${T.label} ▾`),
          h(Btn, { onClick: () => load(), disabled: busy }, "刷新"),
        ),
        paletteOpen ? h("div", { style: { ...S.card, padding: 8, marginBottom: 8 } },
          h("div", { style: { ...S.small, marginBottom: 6 } }, "底色"),
          h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6 } },
            THEMES.map((item) => h("button", {
              key: item.id,
              onClick: () => pickTheme(item.id),
              title: item.label,
              style: {
                display: "flex", alignItems: "center", gap: 5,
                border: `1px solid ${item.id === themeId ? item.accent : item.line}`,
                background: item.card, color: item.ink,
                borderRadius: 999, padding: "3px 9px 3px 4px", fontSize: 11,
                cursor: "pointer", fontFamily: C.sans,
              },
            },
              h("span", {
                style: {
                  width: 12, height: 12, borderRadius: 999, display: "inline-block",
                  background: item.accent, border: `2px solid ${item.bg}`,
                },
              }),
              item.label,
            )),
          ),
        ) : null,
        syncError ? h("div", { style: S.warnBox }, syncError) : null,
        error ? h("div", { style: S.errBox }, error) : null,
        h("div", { style: S.tabs },
          [["writing", "写作"], ["consent", "认证"], ["learning", "学习"], ["prompt", "提示词"]].map(([id, label]) =>
            h("button", { key: id, style: S.tab(tab === id), onClick: () => setTab(id) }, label)),
        ),
        body,
        toast ? h("div", { style: S.toast }, toast) : null,
      );
    }

    /* ---------- 会话标题栏入口 ---------- */
    function OpenButton({ open }) {
      return h("button", {
        style: { border: `1px solid ${C.line}`, background: C.card, color: C.ink, borderRadius: 8, padding: "4px 10px", fontSize: 12, cursor: "pointer", fontFamily: C.sans },
        onClick: open, title: "打开成人写作面板",
      }, "成人写作");
    }

    return {
      inject: ["slots", "remote"],
      async apply(ctx) {
        let remote = null;
        try {
          const dispose = await ctx.remote.$mount(REMOTE);
          remote = ctx.get("remote.adultPanel") ?? null;
          if (typeof dispose === "function") ctx.effect(() => () => { try { dispose(); } catch { /* gone */ } });
          if (!remote) console.error("[novel-adult] remote.adultPanel 未注册");
        } catch (e) { console.error("[novel-adult] remote mount 失败", e); }

        const seat = ctx.inject(["sidebarRightTabs", "sidebarRight"], (scoped) => {
          const tabs = scoped.get("sidebarRightTabs");
          const right = scoped.get("sidebarRight");
          if (!tabs || !right) return null;
          scoped.effect(() => tabs.register({
            id: TAB_ID, kind: TAB_KIND, priority: "extension", keepMounted: true,
            title: () => "成人写作",
            guide: [{ id: TAB_ID, order: 22, title: () => "成人写作", description: () => "开关、档位、认证与写作学习" }],
          }), "novel-adult: tab type");
          scoped.effect(() => scoped.slots.inject("sidebar.right.pane.tab", () => scoped.slots.register(
            { name: "sidebar.right.pane.tab", key: TAB_ID, inject: (sessionId) => ({ sessionId, remote }) }, Panel,
          )), "novel-adult: tab body");
          scoped.effect(() => scoped.slots.inject("conversation.session.header.utilities", () => scoped.slots.register(
            {
              name: "conversation.session.header.utilities", id: "dsh-novel-adult-open", order: 38,
              inject: () => ({ open: () => { try { right.openTab(TAB_KIND); } catch (e) { console.error("[novel-adult] openTab", e); } } }),
            }, OpenButton,
          )), "novel-adult: header button");
          return null;
        });
        ctx.effect(() => () => { try { seat?.(); } catch { /* gone */ } });
      },
    };
  },
});
