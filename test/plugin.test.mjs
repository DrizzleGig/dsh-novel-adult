import test from "node:test";
import assert from "node:assert/strict";
import { makeStore } from "./helpers.mjs";
import { createAdultPlugin } from "../index.js";
import { CRAFT_TEXT, POLICY_TEXT, sectionText } from "../lib/prompt.js";
import { defaultState } from "../lib/state.js";
import { TERMS_VERSION, termsHash } from "../lib/consent.js";
import { POLICY_VERSION } from "../lib/constants.js";

/** 最小 Cordis 上下文替身：只实现插件用到的 effect / on / tools.register / logger。 */
function fakeCtx() {
  const registry = new Map();
  const listeners = new Map();
  const warnings = [];
  return {
    registry,
    listeners,
    warnings,
    effect(fn) {
      fn();
    },
    on(event, handler) {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
      return () => {};
    },
    async emit(event, payload) {
      for (const handler of listeners.get(event) ?? []) await handler(payload);
    },
    logger() {
      return {
        warn(message) {
          warnings.push(String(message));
        },
      };
    },
    tools: {
      register(definition) {
        registry.set(definition.name, definition);
        return () => registry.delete(definition.name);
      },
    },
  };
}

/** 造一个 Agent：记录它作用域里注册的 prompt section。 */
function fakeAgent(sessionId) {
  const sections = [];
  return {
    session: { id: sessionId },
    sections,
    ctx: {
      effect(fn) {
        sections.push(fn());
      },
      systemPrompt: {
        section(definition) {
          return definition;
        },
      },
    },
  };
}

/** 预置「已确认」的状态文件：确认只能由面板完成，测试里直接造数据。 */
function consentedFiles(extra = {}) {
  const base = defaultState();
  base.consent = {
    accepted: true,
    policyVersion: POLICY_VERSION,
    termsVersion: TERMS_VERSION,
    termsHash: termsHash(),
    acceptedAt: "2026-11-28T00:00:00.000Z",
    revokedAt: null,
  };
  return { "state.json": JSON.stringify(base), ...extra };
}

test("apply 注册四个工具，并在 Agent 创建时挂五段提示词", async () => {
  const { store } = makeStore();
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  assert.deepEqual([...ctx.registry.keys()].sort(), [
    "adult_check_character",
    "adult_consent",
    "adult_mode",
    "adult_status",
  ]);

  const agent = fakeAgent("session-a");
  await ctx.emit("agent/created", { agent });
  assert.equal(agent.sections.length, 5);
  for (const section of agent.sections) {
    assert.equal(section.text(), "", "默认关闭，五段为空");
  }
});

test("启用后同一个 Agent 的段文本立刻变非空（不需要重建 Agent）", async () => {
  const { store } = makeStore({ files: consentedFiles() });
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  const agent = fakeAgent("session-a");
  await ctx.emit("agent/created", { agent });

  const enabled = await ctx.registry.get("adult_mode").execute({ enabled: true, tier: "L3" }, { agent });
  assert.equal(enabled.ok, true);

  const texts = agent.sections.map((section) => section.text());
  assert.equal(texts[0], POLICY_TEXT);
  assert.match(texts[1], /详细（L3）/);
  assert.equal(texts[2], "", "没有写作档案时，参考段为空");
  assert.equal(texts[3], CRAFT_TEXT);
  assert.equal(texts[4], "", "没有自定义要求时为空");
});

test("两个会话互不影响", async () => {
  const { store } = makeStore({ files: consentedFiles() });
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  const a = fakeAgent("session-a");
  const b = fakeAgent("session-b");
  await ctx.emit("agent/created", { agent: a });
  await ctx.emit("agent/created", { agent: b });

  await ctx.registry.get("adult_mode").execute({ enabled: true, tier: "L4" }, { agent: a });

  assert.match(a.sections[1].text(), /露骨（L4）/);
  assert.equal(b.sections[1].text(), "", "另一个会话仍是关闭状态");
});

test("新会话只继承档位，不继承启用状态", async () => {
  const { store } = makeStore({ files: consentedFiles() });
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  const first = fakeAgent("session-a");
  await ctx.emit("agent/created", { agent: first });
  await ctx.registry.get("adult_mode").execute(
    { enabled: true, tier: "L2", setDefault: true },
    { agent: first },
  );

  const second = fakeAgent("session-fresh");
  await ctx.emit("agent/created", { agent: second });
  assert.equal(second.sections[1].text(), "", "新会话默认关闭，不会因为上次启用而自动打开");
  const mode = plugin.sessions.resolve(null, "session-fresh");
  assert.equal(mode.enabled, false);
  assert.equal(mode.tier, "L2", "档位作为默认值继承");
});

test("Agent 销毁后只摘掉自己那一份，同会话另一个 Agent 仍保留", async () => {
  const { store } = makeStore();
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  const a = fakeAgent("same");
  const b = fakeAgent("same");
  await ctx.emit("agent/created", { agent: a });
  await ctx.emit("agent/created", { agent: b });
  assert.equal(plugin.sessions.sessionIds().length, 1);

  await ctx.emit("agent/disposed", { agent: a });
  assert.equal(plugin.sessions.sessionIds().length, 1, "b 还在这个会话里");
  await ctx.emit("agent/disposed", { agent: b });
  assert.equal(plugin.sessions.sessionIds().length, 0);
});

test("状态读不出来时保持关闭，并把原因记进 warnings / adult_status", async () => {
  const { store, fs } = makeStore();
  fs.readFile = async () => {
    const error = new Error("EACCES");
    error.code = "EACCES";
    throw error;
  };
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  const agent = fakeAgent("session-a");
  await ctx.emit("agent/created", { agent });
  for (const section of agent.sections) assert.equal(section.text(), "", "读不到状态时不能放开");

  const status = await ctx.registry.get("adult_status").execute({}, { agent });
  assert.equal(status.ok, true);
  assert.equal(status.enabled, false);
  assert.equal(status.blocked, true);
});

test("没有 systemPrompt 的 Agent 被安全跳过，不抛错", async () => {
  const { store } = makeStore();
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  await ctx.emit("agent/created", { agent: { session: { id: "x" }, ctx: {} } });
  await ctx.emit("agent/created", {});
  await ctx.emit("agent/disposed", {});
});

test("blocked 标记压过 enabled：政策升级后已开会话立刻停注入", () => {
  const mode = { enabled: true, tier: "L4", blocked: false };
  assert.notEqual(sectionText("policy", mode), "");
  mode.blocked = true;
  assert.equal(sectionText("policy", mode), "");
  assert.equal(sectionText("intensity", mode), "");
  assert.equal(sectionText("craft", mode), "");
});

test("工具不能代签确认：插件里的 adult_consent(accepted=true) 被拒绝", async () => {
  const { store } = makeStore();
  const plugin = createAdultPlugin({ store });
  const ctx = fakeCtx();
  plugin.apply(ctx);

  const agent = fakeAgent("session-a");
  await ctx.emit("agent/created", { agent });
  const denied = await ctx.registry.get("adult_consent").execute({ accepted: true }, { agent });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "CONSENT_UI_REQUIRED");
});
