import test from "node:test";
import assert from "node:assert/strict";
import { makeStore } from "./helpers.mjs";
import { buildTools } from "../lib/tools.js";
import { createSessionRegistry } from "../lib/sessions.js";
import { CODES, POLICY_VERSION } from "../lib/constants.js";
import { TERMS_VERSION, termsHash } from "../lib/consent.js";
import { defaultState } from "../lib/state.js";

/** 取某个工具的 execute。 */
function toolOf(tools, name) {
  const found = tools.find((tool) => tool.name === name);
  assert.ok(found, `缺少工具 ${name}`);
  return found;
}

/** 造执行上下文：只给工具需要的那部分。 */
function execFor(sessionId) {
  return { agent: { session: { id: sessionId } } };
}

/** 预置一份「已确认」的状态文件（确认只能由面板完成，测试里直接造数据）。 */
function consentedState() {
  const base = defaultState();
  base.consent = {
    accepted: true,
    policyVersion: POLICY_VERSION,
    termsVersion: TERMS_VERSION,
    termsHash: termsHash(),
    acceptedAt: "2026-11-28T00:00:00.000Z",
    revokedAt: null,
  };
  return JSON.stringify(base);
}

async function setup(options = {}) {
  const files = options.consented
    ? { "state.json": consentedState(), ...(options.files ?? {}) }
    : options.files;
  const { store, fs } = makeStore({ ...options, files });
  const sessions = createSessionRegistry();
  const tools = buildTools({ store, sessions });
  return { store, fs, sessions, tools };
}

test("四个工具都注册且参数 schema 合法", async () => {
  const { tools } = await setup();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["adult_status", "adult_consent", "adult_mode", "adult_check_character"],
  );
  for (const tool of tools) {
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 10);
    assert.equal(tool.parameters.type, "object");
    assert.equal(typeof tool.execute, "function");
    assert.equal(typeof tool.output.render, "function");
  }
});

test("未确认时启用被拒绝，且不会写状态文件", async () => {
  const { store, tools } = await setup();
  const result = await toolOf(tools, "adult_mode").execute(
    { enabled: true, tier: "L3" },
    execFor("s1"),
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, CODES.CONSENT_REQUIRED);
  assert.equal(await store.exists(), false);
});

test("确认后可启用与切档，状态落到 state.json，且下次装配读同一对象", async () => {
  const { tools, sessions, fs, store } = await setup({ consented: true });

  const enabled = await toolOf(tools, "adult_mode").execute(
    { enabled: true, tier: "L3" },
    execFor("s1"),
  );
  assert.equal(enabled.ok, true);
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.tier, "L3");

  // 工具改的就是提示词段读的那个对象
  const live = sessions.resolve(null, "s1");
  assert.equal(live.enabled, true);
  assert.equal(live.tier, "L3");
  assert.equal(typeof live.revision, "number");

  const persisted = JSON.parse(await fs.readFile(store.file, "utf8"));
  assert.equal(persisted.sessions.s1.enabled, true);
  assert.equal(persisted.sessions.s1.tier, "L3");
});

test("会话隔离：s1 启用不影响 s2", async () => {
  const { tools, sessions } = await setup({ consented: true });

  // 模拟两个 Agent 已各自登记
  const mode1 = sessions.register({ session: { id: "s1" } }, "s1", { enabled: false, tier: "L1", blocked: false });
  const mode2 = sessions.register({ session: { id: "s2" } }, "s2", { enabled: false, tier: "L1", blocked: false });

  await toolOf(tools, "adult_mode").execute({ enabled: true, tier: "L4" }, execFor("s1"));
  assert.deepEqual({ enabled: mode1.enabled, tier: mode1.tier }, { enabled: true, tier: "L4" });
  assert.deepEqual({ enabled: mode2.enabled, tier: mode2.tier }, { enabled: false, tier: "L1" });

  const s2Status = await toolOf(tools, "adult_status").execute({}, execFor("s2"));
  assert.equal(s2Status.enabled, false);
  assert.equal(s2Status.tier, "L1");
});

test("同一 sessionId 的两个 Agent 各持独立对象，不互相覆盖", async () => {
  const { tools, sessions } = await setup({ consented: true });

  const agentA = { session: { id: "same" } };
  const agentB = { session: { id: "same" } };
  const modeA = sessions.register(agentA, "same", { enabled: false, tier: "L1", blocked: false });
  const modeB = sessions.register(agentB, "same", { enabled: false, tier: "L1", blocked: false });
  assert.notEqual(modeA, modeB);

  // A 调工具：按 Agent 实例命中 modeA；同会话的 B 收到一致性广播，但两者仍是各自的对象
  await toolOf(tools, "adult_mode").execute({ enabled: true, tier: "L3" }, { agent: agentA });
  assert.equal(modeA.enabled, true);
  assert.equal(modeA.tier, "L3");
  assert.equal(modeB.enabled, true, "同一会话内应保持一致");
  assert.notEqual(modeA, modeB, "但不能是同一个对象（否则 A 的写入会覆盖 B 的私有引用）");
});

test("同会话广播：一个 Agent 改档，另一个同会话 Agent 的内存态同步", async () => {
  const { tools, sessions } = await setup({ consented: true });

  const agentA = { session: { id: "same" } };
  const agentB = { session: { id: "same" } };
  sessions.register(agentA, "same", { enabled: false, tier: "L1", blocked: false });
  const modeB = sessions.register(agentB, "same", { enabled: false, tier: "L1", blocked: false });

  await toolOf(tools, "adult_mode").execute({ enabled: true, tier: "L2" }, { agent: agentA });
  assert.equal(modeB.enabled, true, "广播后 B 也应是启用态");
  assert.equal(modeB.tier, "L2");
});

test("只改档位不传 enabled 时保持当前开关状态", async () => {
  const { tools } = await setup({ consented: true });
  // 先真的启用一次（写进 state.json），再只改档位
  const first = await toolOf(tools, "adult_mode").execute({ enabled: true, tier: "L1" }, execFor("s1"));
  assert.equal(first.ok, true);

  const result = await toolOf(tools, "adult_mode").execute({ tier: "L2" }, execFor("s1"));
  assert.equal(result.ok, true);
  assert.equal(result.enabled, true);
  assert.equal(result.tier, "L2");
});

test("非法档位与空参数被拒绝", async () => {
  const { tools } = await setup({ consented: true });

  const badTier = await toolOf(tools, "adult_mode").execute({ tier: "L9" }, execFor("s1"));
  assert.equal(badTier.code, CODES.BAD_ARGS);

  const empty = await toolOf(tools, "adult_mode").execute({}, execFor("s1"));
  assert.equal(empty.code, CODES.BAD_ARGS);
});

test("政策版本不一致时拒绝启用，并同步把已开会话标成阻断", async () => {
  const stale = defaultState();
  stale.consent = {
    accepted: true,
    policyVersion: "0.9.0",
    acceptedAt: "2026-11-01T00:00:00.000Z",
    revokedAt: null,
  };
  const { tools, sessions } = await setup({ files: { "state.json": JSON.stringify(stale) } });
  const live = sessions.register({ session: { id: "s1" } }, "s1", { enabled: true, tier: "L3", blocked: false });

  const result = await toolOf(tools, "adult_mode").execute({ enabled: true, tier: "L2" }, execFor("s1"));
  assert.equal(result.ok, false);
  assert.equal(result.code, CODES.POLICY_VERSION_MISMATCH);
  assert.equal(live.blocked, true, "已开着的会话要立刻停注入");
  assert.equal(live.enabled, true, "只标阻断，不改用户的选择");
});

test("撤销确认会关闭所有活着的会话并标阻断", async () => {
  const { tools, sessions } = await setup({ consented: true });
  const a = sessions.register({ session: { id: "s1" } }, "s1", { enabled: true, tier: "L3", blocked: false });
  const b = sessions.register({ session: { id: "s2" } }, "s2", { enabled: true, tier: "L2", blocked: false });

  const revoked = await toolOf(tools, "adult_consent").execute({ accepted: false }, execFor("s1"));
  assert.equal(revoked.ok, true);
  assert.equal(a.enabled, false);
  assert.equal(b.enabled, false);
  assert.equal(a.blocked, true);
  assert.equal(b.blocked, true);
  assert.equal(revoked.consent.accepted, false);

  const blocked = await toolOf(tools, "adult_mode").execute({ enabled: true }, execFor("s1"));
  assert.equal(blocked.code, CODES.CONSENT_REQUIRED);
});

test("adult_status 在没有 agent 的上下文里也能读状态", async () => {
  const { tools } = await setup();
  const result = await toolOf(tools, "adult_status").execute({}, {});
  assert.equal(result.ok, true);
  assert.equal(result.sessionId, null);
  assert.equal(result.enabled, false);
  assert.match(result.tiers, /L4=露骨/);
  assert.match(String(result.note), /按会话隔离/);
});

test("adult_check_character 走确定性校验并返回结构化报告", async () => {
  const { tools } = await setup();
  const tool = toolOf(tools, "adult_check_character");

  const minor = await tool.execute(
    { characters: [{ id: "a", name: "甲", age: 17 }] },
    execFor("s1"),
  );
  assert.equal(minor.ok, false);
  assert.equal(minor.code, CODES.MINOR_DETECTED);

  const bad = await tool.execute({ characters: "nope" }, execFor("s1"));
  assert.equal(bad.code, CODES.BAD_ARGS);
});

test("adult_consent 参数必须是布尔值", async () => {
  const { tools } = await setup();
  const result = await toolOf(tools, "adult_consent").execute({ accepted: "yes" }, execFor("s1"));
  assert.equal(result.code, CODES.BAD_ARGS);
});

test("setDefault 会把当前设置写成新会话默认值", async () => {
  const { tools, store } = await setup({ consented: true });
  await toolOf(tools, "adult_mode").execute(
    { enabled: true, tier: "L4", setDefault: true },
    execFor("s1"),
  );
  const state = await store.read();
  assert.equal(state.defaults.tier, "L4");
  assert.equal(state.defaults.enabled, undefined, "默认值不再携带启用状态");
});
test("工具不能代签确认：accepted=true 一律拒绝并指向面板", async () => {
  const { tools, store } = await setup();
  const result = await toolOf(tools, "adult_consent").execute({ accepted: true }, execFor("s1"));
  assert.equal(result.ok, false);
  assert.equal(result.code, CODES.CONSENT_UI_REQUIRED);
  assert.match(result.message, /右栏面板|面板/);
  assert.equal(await store.exists(), false, "拒绝时连状态文件都不该建");
});

test("默认值只继承档位：新会话不会因为上次启用而自动打开", async () => {
  const { tools, store } = await setup({ consented: true });
  await toolOf(tools, "adult_mode").execute({ enabled: true, tier: "L4", setDefault: true }, execFor("s1"));
  const state = await store.read();
  assert.equal(state.defaults.tier, "L4");
  assert.equal(state.defaults.enabled, undefined);
});