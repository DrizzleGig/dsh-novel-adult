import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeStore } from "./helpers.mjs";
import { runtime } from "../lib/runtime.js";
import { createSessionRegistry } from "../lib/sessions.js";
import AdultPanelRemote from "../lib/remote.js";
import { CODES } from "../lib/constants.js";
import { POLICY_TEXT } from "../lib/prompt.js";
import { termsHash } from "../lib/consent.js";

/** 造一个最小 Cordis 上下文：只给 remote 用到的服务。 */
function fakeCtx(workspace) {
  const provided = {};
  const registered = [];
  return {
    provided,
    registered,
    agents: {
      get(id) {
        return id === "s1" || id === "s2" ? { session: { id }, ctx: {} } : undefined;
      },
    },
    workingDirectory: { async ensure() { return workspace; } },
    typert: { register(contribution) { registered.push(contribution); } },
    provide(name, value) { provided[name] = value; },
  };
}

async function setup() {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "adult-remote-"));
  const { store } = makeStore();
  runtime.store = store;
  runtime.sessions = createSessionRegistry();
  runtime.lastStateError = null;
  const ctx = fakeCtx(workspace);
  const remote = new AdultPanelRemote(ctx);
  return { ctx, remote, workspace, store };
}

const cleanup = (workspace) => rm(workspace, { recursive: true, force: true });

test("网关返回可序列化的业务码，直接调用保留异常语义", async t => {
  const { ctx, remote, workspace } = await setup();
  t.after(() => cleanup(workspace));
  const api = ctx.provided.adultPanel;
  const blocked = await api.setMode("s1", { enabled: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "CONSENT_REQUIRED");
  assert.match(blocked.message, /「确认」页/);
  const original = { profileId: "main", brief: "初稿", expectedProfileRevision: 0 };
  await api.saveProfile("s1", original);
  const conflict = JSON.parse(JSON.stringify(await api.saveProfile("s1", original)));
  assert.deepEqual(Object.keys(conflict).sort(), ["code", "message", "ok"]);
  assert.equal(conflict.code, "REVISION_CONFLICT");
  assert.equal(conflict.ok, false);
  await assert.rejects(remote.saveProfile("s1", original), { code: "REVISION_CONFLICT" });
  assert.equal((await api.syncStatus("absent", {})).code, "SESSION_NOT_FOUND");
  remote.status = async () => { throw new Error("unexpected"); };
  await assert.rejects(api.status("s1"), /unexpected/);
});

test("构造时注册服务、绑定 typertRemote 并登记 descriptor", async () => {
  const { ctx } = await setup();
  assert.ok(ctx.provided.adultPanel, "必须 ctx.provide('adultPanel')");
  assert.equal(ctx.provided.adultPanel.typertRemote.namespace, "adultPanel");
  assert.equal(ctx.registered.length, 1);
  assert.equal(ctx.registered[0].package, "dsh-novel-adult");
  assert.equal(ctx.registered[0].invocations.length, 10);
});

test("未确认时 status 显示阻断，setMode 被拒绝", async () => {
  const { remote, workspace } = await setup();
  const status = await remote.status("s1");
  assert.equal(status.ok, true);
  assert.equal(status.blocked, true);
  assert.equal(status.enabled, false);
  await assert.rejects(() => remote.setMode("s1", { enabled: true }), (error) => error.code === CODES.CONSENT_REQUIRED);
  await cleanup(workspace);
});

test("确认后可以开关与切档，且写进 state.json", async () => {
  const { remote, workspace, store } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  const next = await remote.setMode("s1", { enabled: true, tier: "L3" });
  assert.equal(next.enabled, true);
  assert.equal(next.tier, "L3");
  const state = await store.read();
  assert.equal(state.sessions.s1.enabled, true);
  assert.equal(state.sessions.s1.tier, "L3");
  await cleanup(workspace);
});

test("导入样本 → 生成档案与简报 → 会话挂上档案并缓存进 state", async () => {
  const { remote, workspace, store } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L2" });

  const result = await remote.importSamples("s1", {
    profileId: "main",
    name: "我的写法",
    texts: [{ name: "样本", text: "他抬起手，指节碰到她的下颌。灯很暗，声音也低。她呼吸乱了。" }],
  });
  assert.equal(result.ok, true);
  assert.equal(result.profileId, "main");
  assert.ok(result.profileBrief.length > 20, "简报应已生成");
  assert.equal(result.profiles.length, 1);
  assert.equal(result.profiles[0].id, "main");

  const state = await store.read();
  assert.equal(state.sessions.s1.profileId, "main");
  assert.ok(state.sessions.s1.brief.includes("写作参考"), "简报缓存在会话条目里");
  assert.equal(state.profiles, undefined, "不再使用按 profileId 的全局缓存表");
  await cleanup(workspace);
});

test("previewPrompt 与真实装配一致：启用时含 P1，未启用时全空", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });

  const off = await remote.previewPrompt("s1");
  assert.equal(off.composed, "", "未启用时不该注入任何东西");

  await remote.setMode("s1", { enabled: true, tier: "L2" });
  await remote.importSamples("s1", { profileId: "main", texts: [{ text: "短句。短句。还是短句。" }] });
  const on = await remote.previewPrompt("s1");
  assert.ok(on.composed.includes(POLICY_TEXT));
  assert.equal(on.sections.length, 5);
  assert.ok(on.sections.find((s) => s.key === "reference").text.length > 0);
  await cleanup(workspace);
});

test("自定义要求进 preview，并自动带钳制句", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L2" });
  await remote.importSamples("s1", { profileId: "main", texts: [{ text: "短句。短句。" }] });
  await remote.saveProfile("s1", { profileId: "main", custom: "多用短句，少用形容词。" });

  const preview = await remote.previewPrompt("s1");
  const custom = preview.sections.find((s) => s.key === "custom");
  assert.match(custom.text, /多用短句/);
  assert.match(custom.text, /一律以边界为准/);
  await cleanup(workspace);
});

test("撤销确认后 preview 立刻为空，且所有会话被关掉", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L3" });
  const live = { enabled: true, tier: "L3", blocked: false };
  runtime.sessions.register({ session: { id: "s1" } }, "s1", live);

  await remote.setConsent("s1", { accepted: false });
  assert.equal(live.enabled, false);
  assert.equal(live.blocked, true);
  const preview = await remote.previewPrompt("s1");
  assert.equal(preview.composed, "");
  await cleanup(workspace);
});

test("不存在的会话 id 报错，不静默返回假数据", async () => {
  const { remote, workspace } = await setup();
  await assert.rejects(() => remote.status("nope"), (error) => error.code === "SESSION_NOT_FOUND");
  await cleanup(workspace);
});

test("空样本导入被拒绝", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await assert.rejects(() => remote.importSamples("s1", { paths: [] }), /没有可分析的样本/);
  await cleanup(workspace);
});
test("条款指纹不对时拒绝确认（旧面板不能放行新政策）", async () => {
  const { remote, workspace } = await setup();
  await assert.rejects(
    () => remote.setConsent("s1", { accepted: true, termsHash: "deadbeef" }),
    (error) => error.code === CODES.CONSENT_STALE,
  );
  await cleanup(workspace);
});

test("status 带出条款文本与指纹，面板据此渲染", async () => {
  const { remote, workspace } = await setup();
  const status = await remote.status("s1");
  assert.equal(status.termsHash, termsHash());
  assert.equal(status.consentClauses.length, 5);
  assert.equal(status.termsVersion, "1.0.0");
  await cleanup(workspace);
});
test("网关绑定形状：typertRemote 三字段必须与 descriptor 完全一致", async () => {
  // 对应 @deepseek-ai/dsh-api-gateway 的 validateBinding / readBinding：
  // binding.service 必须是服务实例本身，serviceKey / namespace 必须与 descriptor 相等。
  const { ctx, workspace } = await setup();
  const service = ctx.provided.adultPanel;
  assert.ok(service, "必须能被 ctx.get('adultPanel') 取到");
  assert.equal(service.typertRemote.service, service);
  assert.equal(service.typertRemote.serviceKey, "adultPanel");
  assert.equal(service.typertRemote.namespace, "adultPanel");

  const registered = ctx.registered[0];
  for (const descriptor of registered.invocations) {
    assert.equal(descriptor.service, service.typertRemote.serviceKey, `${descriptor.method}: service 不一致`);
    assert.equal(descriptor.namespace, service.typertRemote.namespace, `${descriptor.method}: namespace 不一致`);
    assert.equal(typeof service[descriptor.method], "function", `${descriptor.method} 必须是可调用方法`);
  }
  await cleanup(workspace);
});
test("预览带 hash：同状态稳定，换档后变化", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L2" });
  await remote.importSamples("s1", { profileId: "main", texts: [{ text: "短句。短句。短句。" }] });

  const a = await remote.previewPrompt("s1");
  const b = await remote.previewPrompt("s1");
  assert.equal(a.hash, b.hash, "同一状态两次预览必须同 hash");
  assert.equal(a.hash.length, 8);

  await remote.setMode("s1", { tier: "L4" });
  const c = await remote.previewPrompt("s1");
  assert.notEqual(c.hash, a.hash, "换档后 hash 必须变化");
  await cleanup(workspace);
});

test("档案修订号递增，旧修订保存被拒绝", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L2" });
  const first = await remote.importSamples("s1", { profileId: "main", texts: [{ text: "短句。" }] });
  assert.equal(first.profileRevision, 1);

  const saved = await remote.saveProfile("s1", { profileId: "main", brief: "改过的简报", expectedProfileRevision: 1 });
  assert.equal(saved.profileRevision, 2);

  await assert.rejects(
    () => remote.saveProfile("s1", { profileId: "main", brief: "又改一次", expectedProfileRevision: 1 }),
    (error) => error.code === "REVISION_CONFLICT",
  );
  await cleanup(workspace);
});
test("同名档案的缓存按会话隔离，不共用一个 profileId 表", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L2" });
  await remote.importSamples("s1", { profileId: "main", name: "我的写法", texts: [{ text: "短句。短句。短句。" }] });
  const a1 = await remote.snapshot("s1");

  // 第二个会话绑定同一份档案，拿到当时的简报
  await remote.selectProfile("s2", { profileId: "main" });
  const b1 = await remote.snapshot("s2");
  assert.equal(b1.profileBrief, a1.profileBrief);

  // s1 再改简报：只应影响 s1 的缓存，s2 必须保持旧值
  await remote.saveProfile("s1", { profileId: "main", brief: "【写作参考】换成完全不同的描述。" });
  const a2 = await remote.snapshot("s1");
  const b2 = await remote.snapshot("s2");
  assert.match(a2.profileBrief, /完全不同的描述/);
  assert.equal(b2.profileBrief, b1.profileBrief, "s2 的缓存不能被 s1 覆盖");
  await cleanup(workspace);
});

test("撤销确认后切档被拒，且不会把内存态重新打开", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  await remote.setMode("s1", { enabled: true, tier: "L3" });
  const live = { enabled: true, tier: "L3", blocked: false };
  runtime.sessions.register({ session: { id: "s1" } }, "s1", live);

  await remote.setConsent("s1", { accepted: false });
  await assert.rejects(
    () => remote.setMode("s1", { enabled: true, tier: "L4" }),
    (error) => error.code === CODES.CONSENT_REQUIRED,
  );
  assert.equal(live.enabled, false, "事务内拒绝后不能广播启用");
  assert.equal(live.blocked, true);
  await cleanup(workspace);
});
test("导入合计超上限被拒绝（防止一次拖死面板）", async () => {
  const { remote, workspace } = await setup();
  await remote.setConsent("s1", { accepted: true, termsHash: termsHash() });
  const huge = "字".repeat(1_100_000);
  await assert.rejects(
    () => remote.importSamples("s1", { profileId: "main", texts: [{ text: huge }, { text: huge }] }),
    (error) => error.code === "FILE_TOO_LARGE",
  );
  await cleanup(workspace);
});
