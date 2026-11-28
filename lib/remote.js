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
import path from "node:path";
import { DESCRIPTORS } from "./remote-contract.js";
import { createStore, effectiveMode, policyBlocked, profileCache } from "./state.js";
import { runtime, ensureSessions } from "./runtime.js";
import { createProfileStore } from "./profile.js";
import { analyzeSamples, compileBrief } from "./style.js";
import { CRAFT_TEXT, POLICY_TEXT, INTENSITY_TEXT, customText } from "./prompt.js";
import { CODES, POLICY_VERSION, TIERS } from "./constants.js";
import { CONSENT_CLAUSES, TERMS_VERSION, termsHash } from "./consent.js";
import { hashParts } from "./hash.js";

/** 导入上限：单文件 2MB、最多 5 个，够了，也避免把面板拖死。 */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 5;
/** 文本样本合计上限（码点），避免一次把面板拖死。 */
const MAX_TOTAL_CHARS = 2 * 1024 * 1024;

const fail = (message, code = CODES.BAD_ARGS) => {
  const error = new Error(message);
  error.code = code;
  throw error;
};

/** 把 store 包成统一返回结构，client 用 unwrap 拆。 */
const ok = (data) => ({ ok: true, ...data });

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
    if (typeof ctx.provide === "function") ctx.provide("adultPanel", this);
    else if (typeof ctx.set === "function") ctx.set("adultPanel", this);
    // 源码模式发现用的可见绑定（与 TypertRemoteService 同形）。
    this.typertRemote = { service: this, serviceKey: "adultPanel", namespace: "adultPanel" };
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
    return runtime.store ?? (runtime.store = createStore());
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
  async dirFor(id) {
    const agent = this.agent(id);
    const dir = await this.ctx.workingDirectory.ensure(agent);
    if (!dir) fail("拿不到当前工作区目录。", "NO_WORKSPACE");
    return dir;
  }

  profilesFor(dir) {
    return createProfileStore({ root: dir });
  }

  /** 组装一份完整状态给面板。 */
  async snapshot(id) {
    const dir = await this.dirFor(id);
    const state = await this.store().read();
    const entry = state.sessions?.[id] ?? null;
    const effective = effectiveMode(state, id);
    const profileId = entry?.profileId ?? null;
    const cached = profileCache(state, id);
    const profiles = await this.profilesFor(dir).list().catch(() => []);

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
            : null,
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
      profileRevision: profiles.find((item) => item.id === profileId)?.revision ?? null,
      profileBrief: cached.brief,
      profileCustom: cached.custom,
      profiles,
      stateRevision: Number(state.revision ?? 0),
      stateError: runtime.lastStateError,
      tiers: TIERS,
    });
  }

  /** 写会话条目，并同步内存态（面板改完，下一装配立刻生效）。 */
  async writeSession(id, patch) {
    const state = await this.store().update((draft) => {
      const prev = draft.sessions[id] ?? { enabled: false, tier: "L1", updatedAt: null, profileId: null };
      draft.sessions[id] = { ...prev, ...patch, updatedAt: new Date().toISOString() };
      return draft;
    }, { keep: [id] });
    return state;
  }

  async status(id) {
    return this.snapshot(id);
  }

  async setMode(id, options = {}) {
    const { enabled, tier } = options ?? {};
    if (enabled !== undefined && typeof enabled !== "boolean") fail("enabled 必须是布尔值");
    if (tier !== undefined && !TIERS.includes(tier)) fail(`tier 必须是 ${TIERS.join(" / ")} 之一`);
    if (enabled === undefined && tier === undefined) fail("至少给 enabled 或 tier 之一");

    // 门禁必须在事务内重新验证：面板切档的同时作者可能刚撤销了确认，
    // 事务外先读再写会把「已撤销」的会话又打开。
    let committed = null;
    const state = await this.store().update((draft) => {
      if (policyBlocked(draft)) {
        fail(
          !draft.consent.accepted ? "尚未完成首次确认，先去「认证」页确认。" : "合规政策版本已更新，需要重新确认。",
          !draft.consent.accepted ? CODES.CONSENT_REQUIRED : CODES.POLICY_VERSION_MISMATCH,
        );
      }
      const prev = draft.sessions?.[id] ?? { enabled: false, tier: "L1" };
      committed = {
        enabled: enabled === undefined ? prev.enabled === true : enabled,
        tier: tier === undefined ? prev.tier : tier,
      };
      draft.sessions[id] = { ...prev, ...committed, updatedAt: new Date().toISOString() };
      return draft;
    }, { keep: [id] });

    this.sessions().broadcast(id, { ...committed, blocked: false });
    return this.snapshot(id).then((snap) => ({ ...snap, stateRevision: Number(state.revision ?? 0) }));
  }

  async setConsent(id, options = {}) {
    if (typeof options?.accepted !== "boolean") fail("accepted 必须是布尔值");
    if (options.accepted) {
      // 条款指纹对不上 = 面板看到的是旧条款，不能拿旧确认放行新政策。
      if (options.termsHash !== termsHash()) {
        fail("确认条款已更新，请刷新面板后重新阅读并确认。", CODES.CONSENT_STALE);
      }
    }
    const now = new Date().toISOString();
    await this.store().update((draft) => {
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
        draft.defaults = { ...draft.defaults, enabled: false };
        for (const [sid, item] of Object.entries(draft.sessions ?? {})) {
          draft.sessions[sid] = { ...item, enabled: false };
        }
      }
      return draft;
    }, { keep: [id] });

    // 与工具端保持同一语义：确认后解除阻断；撤销后所有会话关闭并阻断。
    if (options.accepted) this.sessions().broadcastAll({ blocked: false });
    else this.sessions().broadcastAll({ enabled: false, blocked: true });

    return this.snapshot(id);
  }

  /** 当前会话绑定的是哪份档案（读磁盘，事务外只用于分支判断）。 */
  async boundProfileId(sessionId) {
    const state = await this.store().read();
    return state.sessions?.[sessionId]?.profileId ?? null;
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
    const dir = await this.dirFor(id);
    const store = this.profilesFor(dir);
    const profileId = typeof options.profileId === "string" && options.profileId ? options.profileId : "main";
    const name = typeof options.name === "string" && options.name.trim() ? options.name.trim() : undefined;

    const texts = [];
    const sources = [];
    const paths = Array.isArray(options.paths) ? options.paths.slice(0, MAX_FILES) : [];
    for (const raw of paths) {
      if (typeof raw !== "string" || !raw.trim()) continue;
      const file = path.resolve(raw.trim());
      const stat = await fs.stat(file).catch(() => null);
      if (!stat || !stat.isFile()) fail(`读不到文件：${file}`);
      if (stat.size > MAX_FILE_BYTES) fail(`文件超过 2MB，请先拆分：${path.basename(file)}`);
      const buffer = await fs.readFile(file);
      // 二进制伪装（含 NUL）直接拒绝；UTF-8 严格解码，解码失败让人自己转码，不静默替换乱码。
      if (buffer.subarray(0, 8192).includes(0)) fail(`不是文本文件（含二进制字节）：${path.basename(file)}`, "UNSUPPORTED_FILE");
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        fail(`不是有效的 UTF-8：${path.basename(file)}。请先转成 UTF-8 再导入。`, "ENCODING_REQUIRED");
      }
      texts.push({ name: path.basename(file), text });
      sources.push({ name: path.basename(file), path: "", chars: [...text.replace(/\s/gu, "")].length, importedAt: new Date().toISOString() });
    }
    for (const item of Array.isArray(options.texts) ? options.texts.slice(0, MAX_FILES) : []) {
      if (typeof item?.text !== "string" || !item.text.trim()) continue;
      texts.push({ name: typeof item.name === "string" ? item.name : "粘贴的样本", text: item.text });
      sources.push({ name: typeof item.name === "string" ? item.name : "粘贴的样本", path: "", chars: [...item.text.replace(/\s/gu, "")].length, importedAt: new Date().toISOString() });
    }
    if (texts.length === 0) fail("没有可分析的样本：给一个或多个本地文件路径，或粘贴文本。");
    if (texts.length > MAX_FILES) fail(`样本最多 ${MAX_FILES} 个，当前 ${texts.length} 个。`);
    const totalChars = texts.reduce((sum, item) => sum + [...item.text].length, 0);
    if (totalChars > MAX_TOTAL_CHARS) {
      fail(`样本合计 ${totalChars} 字，超过上限 ${MAX_TOTAL_CHARS}。请先缩减到 2MB 以内再导入。`, "FILE_TOO_LARGE");
    }

    const metrics = analyzeSamples(texts);
    const brief = compileBrief(metrics);
    const previous = await store.read(profileId);
    const saved = await store.save(profileId, {
      ...previous,
      name: name ?? previous?.name ?? profileId,
      createdAt: previous?.createdAt,
      sources,
      metrics,
      brief,
      enabled: true,
      custom: previous?.custom ?? { append: "" },
    });

    await this.cacheProfile(id, saved);
    await this.writeSession(id, { profileId });
    this.sessions().broadcast(id, { brief: saved.brief, custom: saved.custom?.append ?? "" });
    return this.snapshot(id);
  }

  /**
   * 把档案的简报/自定义要求写进**会话条目**——装配时只能读到这里。
   * 不按 profileId 存全局表：不同工作区可以有同名档案，全局表会互相覆盖。
   */
  async cacheProfile(sessionId, profile) {
    await this.store().update((draft) => {
      const prev = draft.sessions?.[sessionId] ?? { enabled: false, tier: "L1" };
      draft.sessions[sessionId] = {
        ...prev,
        brief: profile?.enabled === false ? "" : profile?.brief ?? "",
        custom: profile?.enabled === false ? "" : profile?.custom?.append ?? "",
        updatedAt: new Date().toISOString(),
      };
      return draft;
    }, { keep: [sessionId] });
  }

  async saveProfile(id, options = {}) {
    const dir = await this.dirFor(id);
    const store = this.profilesFor(dir);
    const profileId = typeof options.profileId === "string" && options.profileId ? options.profileId : "main";
    const previous = await store.read(profileId);
    if (!previous && options.brief === undefined) fail("档案不存在：先导入样本，或至少给一个简报。");

    const saved = await store.save(profileId, {
      ...previous,
      name: typeof options.name === "string" && options.name.trim() ? options.name.trim() : previous?.name,
      brief: typeof options.brief === "string" ? options.brief : previous?.brief,
      enabled: typeof options.enabled === "boolean" ? options.enabled : previous?.enabled,
      custom: { append: typeof options.custom === "string" ? options.custom : previous?.custom?.append ?? "" },
    }, {
      ...(Number.isFinite(options.expectedProfileRevision) ? { expectedRevision: options.expectedProfileRevision } : {}),
    });

    // 只有会话真正绑定了这份档案，才更新它的装配缓存；否则会让「绑定 A、预览 B」。
    const bound = await this.boundProfileId(id);
    if (bound === profileId) {
      await this.cacheProfile(id, saved);
      this.sessions().broadcast(id, { brief: saved.enabled ? saved.brief : "", custom: saved.enabled ? saved.custom.append : "" });
    }
    return this.snapshot(id);
  }

  async deleteProfile(id, options = {}) {
    const dir = await this.dirFor(id);
    const store = this.profilesFor(dir);
    const profileId = String(options?.profileId ?? "");
    if (!profileId) fail("缺少 profileId");
    await store.remove(profileId);
    await this.store().update((draft) => {
      if (draft.sessions?.[id]?.profileId === profileId) {
        draft.sessions[id] = {
          ...draft.sessions[id],
          profileId: null,
          brief: "",
          custom: "",
          updatedAt: new Date().toISOString(),
        };
      }
      return draft;
    }, { keep: [id] });
    this.sessions().broadcast(id, { brief: "", custom: "" });
    return this.snapshot(id);
  }

  async selectProfile(id, options = {}) {
    const dir = await this.dirFor(id);
    const store = this.profilesFor(dir);
    const profileId = typeof options?.profileId === "string" && options.profileId ? options.profileId : null;
    if (profileId) {
      const profile = await store.read(profileId);
      if (!profile) fail(`档案不存在：${profileId}`);
      await this.cacheProfile(id, profile);
      await this.writeSession(id, { profileId });
      this.sessions().broadcast(id, {
        brief: profile.enabled ? profile.brief : "",
        custom: profile.enabled ? profile.custom.append : "",
      });
    } else {
      await this.writeSession(id, { profileId: null, brief: "", custom: "" });
      this.sessions().broadcast(id, { brief: "", custom: "" });
    }
    return this.snapshot(id);
  }

  /**
   * 预览「下一次装配会注入什么」。
   * 直接调用装配同款 sectionText 逻辑的原料，保证面板看到的与真实注入一致。
   */
  async previewPrompt(id) {
    const dir = await this.dirFor(id);
    const state = await this.store().read();
    const entry = state.sessions?.[id] ?? null;
    const effective = effectiveMode(state, id);
    const cached = profileCache(state, id);
    const enabled = effective.enabled && !policyBlocked(state);
    const tier = effective.tier;

    const sections = [
      { key: "policy", order: 4000, text: enabled ? POLICY_TEXT : "" },
      { key: "intensity", order: 6100, text: enabled ? INTENSITY_TEXT[tier] ?? "" : "" },
      { key: "reference", order: 6150, text: enabled ? cached.brief : "" },
      { key: "craft", order: 6200, text: enabled ? CRAFT_TEXT : "" },
      { key: "custom", order: 6250, text: enabled ? customText(cached.custom) : "" },
    ];
    const composed = sections.filter((s) => s.text).map((s) => s.text).join("\n\n");
    // 与装配同源的指纹：同档位/同简报/同自定义要求 → 同 hash。
    const hash = hashParts(sections.map((s) => s.text));
    return ok({
      code: CODES.OK,
      sessionId: id,
      workspace: dir,
      enabled,
      tier,
      blocked: policyBlocked(state),
      sections,
      composed,
      hash,
      chars: composed.length,
    });
  }
}

export default AdultPanelRemote;
