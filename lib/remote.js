/**
 * 面板的 Host 半：右栏所有读写都走这里。
 *
 * 三件事必须和工具端一致，否则「面板显示 A、实际注入 B」：
 * 1. 状态读写用同一个 store（lib/state.js）；
 * 2. 改档/开关后立刻广播到内存态（lib/runtime.js 的会话表）；
 * 3. 预览用的是真实装配会调用的同一个 sectionText()。
 *
 * 这里不发网络请求、不调用模型；导入只读作者指定的本地文件。
 */

import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { DESCRIPTORS } from "./remote-contract.js";
import { closeModes, createStore, effectiveMode, policyBlocked, profileCache, sessionEntry, workspaceKey } from "./state.js";
import { runtime, ensureSessions } from "./runtime.js";
import { createProfileStore } from "./profile.js";
import { analyzeSamples, compileBrief } from "./style.js";
import { sectionText } from "./prompt.js";
import { CODES, POLICY_VERSION, SECTIONS, TIERS } from "./constants.js";
import { CONSENT_CLAUSES, TERMS_VERSION, termsHash } from "./consent.js";
import { describeTurn } from "./turn.js";
import { compareWriting, styleSummary } from "./review.js";
import { hashParts } from "./hash.js";

/** 文件和粘贴文本共享同一 UTF-8 字节预算。 */
const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;

const fail = (message, code = CODES.BAD_ARGS) => {
  const error = new Error(message);
  error.code = code;
  throw error;
};

/** 把 store 包成统一返回结构，client 用 unwrap 拆。 */
const ok = (data) => ({ ok: true, ...data });

// DSH 网关把抛出的异常统一转成 gateway/internal。只在传输边界转换已知的业务拒绝。
const panelErrors = new Set([
  CODES.BAD_ARGS, CODES.CONSENT_REQUIRED, CODES.CONSENT_STALE, CODES.POLICY_VERSION_MISMATCH,
  CODES.REVISION_CONFLICT, CODES.STATE_SCHEMA_UNSUPPORTED, CODES.STATE_IO_FAILED,
  "SESSION_NOT_FOUND", "NO_WORKSPACE", "WORKSPACE_CHANGED", "BAD_PROFILE_ID",
  "PATH_ESCAPE", "FILE_TOO_LARGE", "UNSUPPORTED_FILE", "ENCODING_REQUIRED",
]);

function panelService(remote) {
  const service = {};
  for (const { method } of DESCRIPTORS) {
    service[method] = async (...args) => {
      try {
        return await remote[method](...args);
      } catch (error) {
        if (!panelErrors.has(error?.code)) throw error;
        return { ok: false, code: error.code, message: error.message };
      }
    };
  }
  service.typertRemote = { service, serviceKey: "adultPanel", namespace: "adultPanel" };
  return service;
}

function renderPreview(mode) {
  const sections = Object.entries(SECTIONS).map(([key, meta]) => ({
    key, order: meta.order, text: sectionText(key, mode),
  }));
  const composed = sections.filter(s => s.text).map(s => s.text).join("\n\n");
  return { sections, composed, hash: hashParts(sections.map(s => s.text)), chars: composed.length };
}

/**
 * 面板服务。
 *
 * 注意：**不 import `@deepseek-ai/dsh-typert-protocol`**。
 * 那个包只存在于宿主的安装目录（asar）里，第三方插件目录解析不到它——
 * 装了 `dsh-novel-comment` / `dsh-novel-character` 的机器上它们的 remote 行同样会
 * ERR_MODULE_NOT_FOUND。这里改成手写服务注册：自己 `ctx.provide` 一个对象、
 * 显式声明 descriptor、给出网关需要的 `typertRemote` 绑定，运行时不依赖任何 @deepseek-ai 包。
 */
class AdultPanelRemote {
  static inject = ["agents", "workingDirectory", "typert"];

  constructor(ctx) {
    this.ctx = ctx;
    // 注册为 Cordis 服务（网关按 namespace 找它）。
    const service = panelService(this);
    if (typeof ctx.provide === "function") ctx.provide("adultPanel", service);
    else if (typeof ctx.set === "function") ctx.set("adultPanel", service);
    ctx.typert.register({
      package: "dsh-novel-adult",
      face: "host",
      schemas: [],
      model: { services: [], events: [], objects: [] },
      invocations: DESCRIPTORS,
    });
  }

  /** 状态仓库：优先用插件实例里那一份，保证 revision 与内存一致。 */
  store() {
    const store = runtime.store ?? (runtime.store = createStore());
    store.attachSessions(this.sessions());
    return store;
  }

  sessions() {
    return ensureSessions();
  }

  agent(id) {
    const agent = this.ctx.agents.get(id);
    if (!agent) fail("会话尚未加载或已关闭，请重新打开会话后重试。", "SESSION_NOT_FOUND");
    return agent;
  }

  /** 拿到该会话的工作区目录（面板据此读写作品级档案）。 */
  async dirFor(id, expectedWorkspace) {
    const agent = this.agent(id);
    const dir = await this.ctx.workingDirectory.ensure(agent);
    if (!dir) fail("拿不到当前工作区目录。", "NO_WORKSPACE");
    const key = workspaceKey(dir);
    if (expectedWorkspace !== undefined && key !== workspaceKey(expectedWorkspace)) {
      fail("当前工作区已改变，请刷新后重试。", "WORKSPACE_CHANGED");
    }
    const live = this.sessions().resolve(agent, id);
    if (live && live.workspace !== key) {
      this.sessions().broadcast(id, { workspace: key, brief: "", custom: "" });
      await this.sessions().reloadWorkspace(this.store(), id, key);
    }
    return dir;
  }

  profilesFor(dir) {
    return createProfileStore({ root: dir });
  }

  /** 组装一份完整状态给面板。 */
  async snapshot(id, dir = null) {
    dir ??= await this.dirFor(id);
    const state = await this.store().read();
    const key = workspaceKey(dir);
    const entry = state.sessions?.[id];
    const effective = effectiveMode(state, id);
    const live = this.sessions().resolve(this.agent(id), id);
    const turn = describeTurn(live?.workspace === key ? live : null);
    const profileId = entry?.profileWorkspace === key ? entry.profileId : null;
    const cached = profileCache(state, id, key);
    const profilesStore = this.profilesFor(dir);
    let profiles = [];
    let editor = null;
    let profileError = null;
    // 编辑内容与修订取自同一次读取，普通编辑不更新其他会话的注入快照。
    try {
      profiles = await profilesStore.list();
      if (profileId) editor = await profilesStore.read(profileId);
    } catch (error) {
      profileError = error.message;
    }

    return ok({
      code: CODES.OK,
      sessionId: id,
      workspace: dir,
      enabled: effective.enabled,
      tier: effective.tier,
      blocked: policyBlocked(state),
      blockReason: state.unsupported
        ? "state.schemaVersion 高于本插件支持的版本，请升级插件。"
        : !state.consent.accepted
          ? "尚未完成首次确认。"
          : state.consent.policyVersion !== POLICY_VERSION
            ? "合规政策版本已更新，需要重新确认。"
            : policyBlocked(state) ? "使用条款已更新，请重新阅读并确认。" : null,
      consent: {
        accepted: state.consent.accepted === true,
        policyVersion: state.consent.policyVersion,
        acceptedAt: state.consent.acceptedAt,
        revokedAt: state.consent.revokedAt,
      },
      policyVersion: POLICY_VERSION,
      termsVersion: TERMS_VERSION,
      termsHash: termsHash(),
      consentClauses: [...CONSENT_CLAUSES],
      profileId,
      profileRevision: profileId ? entry.profileRevision : null,
      editor: editor ? {
        revision: editor.revision, brief: editor.brief, custom: editor.custom.append,
        enabled: editor.enabled, name: editor.name, style: styleSummary(editor.metrics),
        history: editor.history.map(v => ({
          name: v.name, revision: v.revision, updatedAt: v.updatedAt, enabled: v.enabled,
          brief: v.brief, custom: v.custom.append, chars: v.metrics?.chars ?? 0,
        })),
      } : null,
      profileBrief: cached.brief,
      profileCustom: cached.custom,
      turn,
      preview: renderPreview({ ...effective, brief: cached.brief, custom: cached.custom, scene: turn.pending || turn.active, sceneNumber: turn.number }),
      profiles,
      stateRevision: Number(state.revision ?? 0),
      stateError: state.readError ?? profileError ?? runtime.lastStateError,
      unsupported: !!state.unsupported,
      tiers: TIERS,
    });
  }

  async status(id) {
    return this.snapshot(id);
  }

  // 前台面板只核对 Agent 的内存版本。没有变化时不读状态文件，也不枚举档案目录。
  async syncStatus(id, options = {}) {
    const agent = this.agent(id);
    const live = this.sessions().resolve(agent, id);
    const current = this.ctx.workingDirectory.get?.(agent.session);
    if (live && current && options.workspace && live.workspace === workspaceKey(current)
      && live.workspace === workspaceKey(options.workspace) && live.revision === options.stateRevision
      && (live.turn?.revision ?? 0) === (options.turnRevision ?? options.turn?.revision ?? 0)) {
      return ok({ unchanged: true });
    }
    return this.snapshot(id);
  }

  async checkedProfile(id, dir, options) {
    const { profileId, expectedProfileRevision } = options;
    const entry = (await this.store().read()).sessions[id];
    if (!profileId || entry?.profileWorkspace !== workspaceKey(dir) || entry.profileId !== profileId) {
      fail("当前档案已切换，请刷新后重新选择。", CODES.REVISION_CONFLICT);
    }
    const profile = await this.profilesFor(dir).read(profileId);
    if (!profile || profile.revision !== expectedProfileRevision) {
      fail("档案版本已改变，请刷新后重试。", CODES.REVISION_CONFLICT);
    }
    return profile;
  }

  // 只安排在下一次 turn/start 领取，不读取历史消息，不把临时要求写入档案。
  async setTurn(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    const { action, text } = options;
    const reference = action === "check" ? await this.checkedProfile(id, dir, options) : null;
    const agent = this.agent(id);
    const live = this.sessions().resolve(agent, id);
    const t = live?.turn;
    if (!t || live.workspace !== workspaceKey(dir) ||
        (this.ctx.workingDirectory.get && workspaceKey(this.ctx.workingDirectory.get(agent.session)) !== live.workspace)) {
      fail("会话目录已变化，请刷新后重试。", "WORKSPACE_CHANGED");
    }
    if (t.revision !== options.turnRevision) fail("本轮设置已更新，请刷新。", CODES.REVISION_CONFLICT);
    if (["arm", "retry", "check"].includes(action)) {
      if (live.blocked || !live.enabled) fail("请先确认并开启本会话的写作模式。", CODES.CONSENT_REQUIRED);
      if (t.number !== null || agent.status === "running") fail("请等当前生成结束，再设置下一轮。");
    }
    if (action === "arm") {
      if (typeof text !== "string" || !text.trim() || text.length > 600) fail("请填写 1 至 600 个字符的场景要求。");
      t.pending = text.trim();
      t.interrupted = "";
    } else if (action === "retry" && t.interrupted) {
      t.pending = t.interrupted;
      t.interrupted = "";
    } else if (action === "clear") {
      if (t.active) fail("当前轮已开始，无法撤回已提交的要求。");
      t.pending = t.interrupted = "";
    } else if (action === "check") {
      if (!reference.enabled || !styleSummary(reference.metrics) || live.profileId !== reference.id ||
          live.profileRevision !== reference.revision) fail("请选用有样本统计的最新已启用档案。");
      t.check = { metrics: reference.metrics };
      t.result = null;
    } else if (action === "cancelCheck") {
      t.check = null;
      t.result = null;
    } else fail("无法完成本轮设置，请刷新后重试。");
    t.revision++;
    return this.snapshot(id, dir);
  }

  async reviewText(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    const profile = await this.checkedProfile(id, dir, options);
    return ok({ report: compareWriting(profile.metrics, options.text) });
  }

  async useRevision(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    const { profileId, expectedProfileRevision, revision, action } = options;
    if (!Number.isSafeInteger(expectedProfileRevision) || !Number.isSafeInteger(revision)) fail("请选择要使用的修订。");
    await this.checkedProfile(id, dir, options);
    const store = this.profilesFor(dir);
    const source = current => {
      const found = current?.revision === revision ? current : current?.history.find(item => item.revision === revision);
      if (!found) fail("该版本已不在历史中，请刷新。", CODES.REVISION_CONFLICT);
      return found;
    };
    if (action === "restore") {
      await store.save(profileId, current => {
        const old = source(current);
        if (current === old) fail("已是最新版本。");
        return { ...old, enabled: current.enabled };
      }, {
        expectedRevision: expectedProfileRevision,
        committed: saved => this.updateBindings(id, dir, profileId, saved, false, profileId),
      });
    } else if (action === "fork") {
      const newId = "profile-" + randomUUID();
      await store.transaction(profileId, { expectedRevision: expectedProfileRevision }, async current => {
        const old = source(current);
        const name = typeof options.name === "string" && options.name.trim() ? options.name.trim()
          : old.name.slice(0, 40) + " · 试验 r" + revision;
        await store.save(newId, { ...old, enabled: true, name, createdAt: new Date().toISOString() }, {
          expectedRevision: 0, committed: saved => this.updateBindings(id, dir, newId, saved, true, profileId),
        });
      });
    } else fail("不支持的版本操作。");
    return this.snapshot(id, dir);
  }

  async setMode(id, options = {}) {
    const { enabled, tier } = options ?? {};
    if (enabled !== undefined && typeof enabled !== "boolean") fail("enabled 必须是布尔值");
    if (tier !== undefined && !TIERS.includes(tier)) fail(`tier 必须是 ${TIERS.join(" / ")} 之一`);
    if (enabled === undefined && tier === undefined) fail("至少给 enabled 或 tier 之一");

    // 门禁必须在事务内重新验证：面板切档的同时作者可能刚撤销了确认，
    // 事务外先读再写会把「已撤销」的会话又打开。
    const dir = await this.dirFor(id);
    await this.store().update((draft) => {
      this.agent(id);
      if (policyBlocked(draft)) {
        fail(
          !draft.consent.accepted ? "尚未完成首次确认，请先阅读「确认」页的使用约定。" : "合规政策版本已更新，需要重新确认。",
          !draft.consent.accepted ? CODES.CONSENT_REQUIRED : CODES.POLICY_VERSION_MISMATCH,
        );
      }
      const prev = sessionEntry(draft, id);
      const committed = {
        enabled: enabled === undefined ? prev.enabled === true : enabled,
        tier: tier === undefined ? prev.tier : tier,
      };
      draft.sessions[id] = { ...prev, ...committed, updatedAt: new Date().toISOString() };
      return draft;
    }, { keep: [id] });

    return this.snapshot(id, dir);
  }

  async setConsent(id, options = {}) {
    if (typeof options?.accepted !== "boolean") fail("accepted 必须是布尔值");
    if (options.accepted) {
      // 条款指纹对不上 = 面板看到的是旧条款，不能拿旧确认放行新政策。
      if (options.termsHash !== termsHash()) {
        fail("确认条款已更新，请刷新面板后重新阅读并确认。", CODES.CONSENT_STALE);
      }
    }
    const dir = await this.dirFor(id);
    const now = new Date().toISOString();
    await this.store().update((draft) => {
      this.agent(id);
      if (!options.accepted || policyBlocked(draft)) closeModes(draft);
      if (options.accepted) {
        draft.consent = {
          accepted: true,
          policyVersion: POLICY_VERSION,
          termsVersion: TERMS_VERSION,
          termsHash: termsHash(),
          acceptedAt: now,
          revokedAt: null,
        };
      } else {
        draft.consent = {
          accepted: false,
          policyVersion: null,
          termsVersion: null,
          termsHash: null,
          acceptedAt: null,
          revokedAt: now,
        };
      }
      return draft;
    }, { keep: [id] });

    return this.snapshot(id, dir);
  }

  async listProfiles(id) {
    const dir = await this.dirFor(id);
    return ok({ code: CODES.OK, profiles: await this.profilesFor(dir).list() });
  }

  /**
   * 导入样本：读作者给的路径（或直接给的文本）→ 确定性分析 → 写档案 → 广播简报。
   * 只读指定文件，不复制原文进插件目录。
   */
  async importSamples(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    const store = this.profilesFor(dir);
    let profileId = options.profileId || "main";
    if (options.createNew) profileId = (await store.list()).length ? "profile-" + randomUUID() : "main";
    const name = typeof options.name === "string" && options.name.trim() ? options.name.trim() : undefined;

    const texts = [];
    const sources = [];
    const paths = Array.isArray(options.paths) ? options.paths : [];
    const pasted = Array.isArray(options.texts) ? options.texts : [];
    if (paths.length + pasted.length > MAX_FILES) fail("每次最多导入 5 份样本，本次未导入。");
    let bytes = 0;
    function countBytes(size) {
      bytes += size;
      if (bytes > MAX_TOTAL_BYTES) fail("样本合计超过 2 MiB，请缩减后再导入。", "FILE_TOO_LARGE");
    }
    for (const raw of paths) {
      if (typeof raw !== "string" || !raw.trim()) fail("样本路径不能为空。");
      const file = path.resolve(dir, raw.trim().replace(/^"(.+)"$/, "$1"));
      const stat = await fs.stat(file).catch(() => null);
      if (!stat || !stat.isFile()) fail(`读不到文件：${path.basename(file)}。请检查路径和访问权限。`);
      countBytes(stat.size);
      const buffer = await fs.readFile(file);
      countBytes(buffer.length - stat.size);
      // 二进制伪装（含 NUL）直接拒绝；UTF-8 严格解码，解码失败让人自己转码，不静默替换乱码。
      if (buffer.includes(0)) fail(`不是文本文件（含二进制字节）：${path.basename(file)}`, "UNSUPPORTED_FILE");
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        fail(`不是有效的 UTF-8：${path.basename(file)}。请先转成 UTF-8 再导入。`, "ENCODING_REQUIRED");
      }
      if (!text.trim()) fail("文件中没有可分析的文本：" + path.basename(file));
      texts.push({ name: path.basename(file), text });
      sources.push({ name: path.basename(file), path: "", chars: [...text.replace(/\s/gu, "")].length, importedAt: new Date().toISOString() });
    }
    for (const item of pasted) {
      if (typeof item?.text !== "string" || !item.text.trim()) fail("样本文本不能为空。");
      countBytes(Buffer.byteLength(item.text, "utf8"));
      texts.push({ name: typeof item.name === "string" ? item.name : "粘贴的样本", text: item.text });
      sources.push({ name: typeof item.name === "string" ? item.name : "粘贴的样本", path: "", chars: [...item.text.replace(/\s/gu, "")].length, importedAt: new Date().toISOString() });
    }
    if (texts.length === 0) fail("没有可分析的样本：给一个或多个本地文件路径，或粘贴文本。");
    const metrics = analyzeSamples(texts);
    const brief = compileBrief(metrics);
    if (!brief.trim()) fail("样本没有可用内容，原档案保持不变。");
    await store.save(profileId, previous => ({
      ...previous,
      name: name ?? previous?.name ?? (options.createNew ? sources[0].name : profileId),
      sources, metrics, brief, enabled: true,
    }), {
      expectedRevision: options.createNew ? 0 : options.expectedProfileRevision ?? 0,
      committed: saved => this.updateBindings(id, dir, profileId, saved, true),
    });
    return this.snapshot(id, dir);
  }

  /** 档案 ID、归属、修订和注入内容一次提交。停用或删除会清除同一工作区的所有关联缓存。 */
  async updateBindings(id, dir, profileId, profile, select = false, sourceId = null) {
    const key = workspaceKey(dir);
    const updatedAt = new Date().toISOString();
    const binding = {
      profileId: profile?.id ?? null,
      profileWorkspace: profile ? key : null,
      profileRevision: profile?.revision ?? null,
      brief: profile?.enabled ? profile.brief : "",
      custom: profile?.enabled ? profile.custom.append : "",
      updatedAt,
    };
    await this.store().update(draft => {
      const agent = this.agent(id);
      if (this.ctx.workingDirectory.get && workspaceKey(this.ctx.workingDirectory.get(agent.session)) !== key) {
        fail("当前工作区已改变，请刷新后重试。", "WORKSPACE_CHANGED");
      }
      if (sourceId && (draft.sessions[id]?.profileWorkspace !== key || draft.sessions[id]?.profileId !== sourceId)) {
        fail("当前会话已切换档案，操作已取消。", CODES.REVISION_CONFLICT);
      }
      if (profileId && !profile?.enabled) {
        for (const entry of Object.values(draft.sessions)) {
          if (entry.profileWorkspace === key && entry.profileId === profileId) Object.assign(entry, binding);
        }
      }
      const entry = sessionEntry(draft, id);
      if (select || (entry.profileWorkspace === key && entry.profileId === profileId)) {
        draft.sessions[id] = { ...entry, ...binding };
      }
    }, { keep: [id] });
  }

  async expectedRevision(id, dir, profileId, options) {
    if (options.expectedProfileRevision !== undefined) return options.expectedProfileRevision;
    // 兼容旧调用者。没有明确基准时，只允许按本会话绑定的版本写入或新建。
    const entry = (await this.store().read()).sessions[id];
    return entry?.profileWorkspace === workspaceKey(dir) && entry.profileId === profileId
      ? entry.profileRevision ?? 0 : 0;
  }

  async saveProfile(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    // 手写档案不需要样本。新建永远分配新 id，保存和选用共享原来的回滚逻辑。
    const create = options.createNew === true;
    if (create && ![options.brief, options.custom].some(value => typeof value === "string" && value.trim())) {
      fail("请先填写写法简报或作者要求。");
    }
    const profileId = create ? "profile-" + randomUUID() : options.profileId || "main";
    for (const [key, max] of [["brief", 600], ["custom", 2000]]) {
      if (options[key] !== undefined && (typeof options[key] !== "string" || options[key].length > max)) {
        fail(`${key} 必须是长度不超过 ${max} 的文本。`);
      }
    }
    await this.profilesFor(dir).save(profileId, previous => {
      if (!previous && !create && options.brief === undefined) fail("档案不存在：先导入样本，或至少给一个简报。");
      return {
        ...previous,
        name: typeof options.name === "string" && options.name.trim() ? options.name.trim() : previous?.name ?? "手写档案",
        brief: options.brief ?? previous?.brief,
        enabled: typeof options.enabled === "boolean" ? options.enabled : previous?.enabled ?? create,
        custom: { append: options.custom ?? previous?.custom?.append ?? "" },
      };
    }, {
      expectedRevision: create ? 0 : await this.expectedRevision(id, dir, profileId, options),
      committed: saved => this.updateBindings(id, dir, profileId, saved, create),
    });
    return this.snapshot(id, dir);
  }

  async deleteProfile(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    const profileId = options.profileId;
    if (!profileId) fail("缺少 profileId");
    await this.profilesFor(dir).remove(profileId, {
      expectedRevision: await this.expectedRevision(id, dir, profileId, options),
      committed: () => this.updateBindings(id, dir, profileId, null),
    });
    return this.snapshot(id, dir);
  }

  async selectProfile(id, options = {}) {
    const dir = await this.dirFor(id, options.workspace);
    const profileId = options.profileId || null;
    if (profileId) {
      await this.profilesFor(dir).transaction(profileId, { expectedRevision: options.expectedProfileRevision }, async profile => {
        if (!profile) fail("档案不存在：" + profileId);
        await this.updateBindings(id, dir, profileId, profile, true);
      });
    } else {
      await this.updateBindings(id, dir, null, null, true);
    }
    return this.snapshot(id, dir);
  }

  /**
   * 预览「下一次装配会注入什么」。
   * 直接调用装配同款 sectionText 逻辑的原料，保证面板看到的与真实注入一致。
   */
  async previewPrompt(id) {
    const dir = await this.dirFor(id);
    const state = await this.store().read();
    const { enabled, tier, blocked } = effectiveMode(state, id);
    const { brief, custom } = profileCache(state, id, workspaceKey(dir));
    const turn = describeTurn(this.sessions().resolve(this.agent(id), id));
    return ok({
      code: CODES.OK,
      sessionId: id,
      workspace: dir,
      enabled,
      tier,
      blocked: policyBlocked(state),
      ...renderPreview({ enabled, tier, blocked, brief, custom, scene: turn.pending || turn.active, sceneNumber: turn.number }),
    });
  }
}

export default AdultPanelRemote;
