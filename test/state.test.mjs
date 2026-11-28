import test from "node:test";
import assert from "node:assert/strict";
import { makeStore } from "./helpers.mjs";
import {
  defaultState,
  effectiveMode,
  normalizeState,
  policyBlocked,
} from "../lib/state.js";
import { TERMS_VERSION, termsHash } from "../lib/consent.js";
import { POLICY_VERSION } from "../lib/constants.js";

test("状态文件不存在时回落安全默认：关闭、未确认", async () => {
  const { store } = makeStore();
  const state = await store.read();
  assert.equal(state.consent.accepted, false);
  assert.equal(state.defaults.enabled, undefined, "默认值只存档位");
  assert.equal(policyBlocked(state), true);
  assert.equal(await store.exists(), false);
});

test("坏 JSON 会备份成 .corrupt.<ts> 并回落默认", async () => {
  const { store, fs } = makeStore({ files: { "state.json": "{ not json" } });
  const state = await store.read();
  assert.equal(state.corrupted, true);
  assert.equal(state.consent.accepted, false);
  const backups = [...fs.files.keys()].filter((key) => key.includes(".corrupt."));
  assert.equal(backups.length, 1);
  assert.match(fs.files.get(backups[0]), /not json/);
});

test("schemaVersion 高于支持范围时保留文件但拒绝启用", async () => {
  const { store } = makeStore({
    files: { "state.json": JSON.stringify({ ...defaultState(), schemaVersion: 99 }) },
  });
  const state = await store.read();
  assert.equal(state.unsupported, true);
  assert.equal(policyBlocked(state), true);
  assert.equal(effectiveMode(state, "s1").enabled, false);
});

test("update 串行提交，revision 递增且不产生临时文件残留", async () => {
  const { store, fs } = makeStore();
  const a = await store.update((draft) => {
    draft.defaults = { enabled: true, tier: "L2" };
    return draft;
  });
  assert.equal(a.revision, 1);
  const b = await store.update((draft) => {
    draft.defaults = { enabled: true, tier: "L3" };
    return draft;
  });
  assert.equal(b.revision, 2);
  const leftovers = [...fs.files.keys()].filter((key) => key.endsWith(".tmp"));
  assert.deepEqual(leftovers, []);
  const persisted = JSON.parse(await fs.readFile(store.file, "utf8"));
  assert.equal(persisted.defaults.tier, "L3");
  assert.equal(persisted.updatedAt, b.updatedAt);
});

test("并发 update 不会丢更新（进程内写锁）", async () => {
  const { store } = makeStore();
  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      store.update((draft) => {
        draft.sessions[`s${index}`] = { enabled: true, tier: "L2", updatedAt: "2026-11-28T00:00:00.000Z" };
        return draft;
      })),
  );
  const state = await store.read();
  assert.equal(Object.keys(state.sessions).length, 12);
  assert.equal(state.revision, 12);
});

test("sessions 只保留最近 50 条", async () => {
  const { store } = makeStore();
  await store.update((draft) => {
    for (let i = 0; i < 60; i += 1) {
      const stamp = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
      draft.sessions[`s${String(i).padStart(3, "0")}`] = { enabled: true, tier: "L1", updatedAt: stamp };
    }
    return draft;
  });
  const state = await store.read();
  assert.equal(Object.keys(state.sessions).length, 50);
  assert.ok(state.sessions.s059, "最新一条必须保留");
  assert.equal(state.sessions.s000, undefined, "最旧一条应被裁掉");
});

test("写入失败显式报错，不静默成功", async () => {
  const { store, fs } = makeStore();
  fs.makeOpenFail();
  await assert.rejects(
    () => store.update((draft) => {
      draft.defaults.enabled = true;
      return draft;
    }),
    (error) => error.code === "STATE_IO_FAILED",
  );
});

test("effectiveMode：会话条目优先于默认值，且被政策门禁压成关闭", async () => {
  const base = defaultState();
  base.consent = {
    accepted: true,
    policyVersion: POLICY_VERSION,
    termsVersion: TERMS_VERSION,
    termsHash: termsHash(),
    acceptedAt: "2026-11-28T00:00:00.000Z",
    revokedAt: null,
  };
  base.defaults = { enabled: true, tier: "L1" };
  base.sessions = { s1: { enabled: true, tier: "L4", updatedAt: "2026-11-28T01:00:00.000Z" } };

  const perSession = effectiveMode(base, "s1");
  assert.deepEqual({ enabled: perSession.enabled, tier: perSession.tier, source: perSession.source }, {
    enabled: true,
    tier: "L4",
    source: "session",
  });

  // 没有会话条目 = 关闭：默认值只给档位，不给启用。
  const inherited = effectiveMode(base, "s2");
  assert.deepEqual({ enabled: inherited.enabled, tier: inherited.tier, source: inherited.source }, {
    enabled: false,
    tier: "L1",
    source: "defaults",
  });

  const stale = { ...base, consent: { ...base.consent, policyVersion: "0.9.0" } };
  assert.equal(policyBlocked(stale), true);
  assert.equal(effectiveMode(stale, "s1").enabled, false);
});

test("normalizeState 丢弃非法会话条目与非法档位", async () => {
  const raw = {
    schemaVersion: 1,
    consent: { accepted: true, policyVersion: POLICY_VERSION },
    defaults: { enabled: "yes", tier: "L9" },
    sessions: {
      good: { enabled: true, tier: "L3", updatedAt: "2026-11-28T00:00:00.000Z" },
      bad: "nope",
      alsoBad: { enabled: true, tier: "XX" },
    },
  };
  const state = normalizeState(raw);
  assert.equal(state.defaults.tier, "L1");
  assert.equal(state.defaults.enabled, undefined, "默认值不再保存启用状态");
  assert.deepEqual(Object.keys(state.sessions).sort(), ["alsoBad", "good"]);
  assert.equal(state.sessions.alsoBad.tier, "L1");
});

test("normalizeState 拒绝结构性坏数据", () => {
  assert.equal(normalizeState(null), null);
  assert.equal(normalizeState([]), null);
  assert.equal(normalizeState({ schemaVersion: 0 }), null);
  assert.equal(normalizeState({ schemaVersion: "x" }), null);
});
test("未知高版本状态拒绝写入，不降级覆盖", async () => {
  const { store } = makeStore({
    files: { "state.json": JSON.stringify({ ...defaultState(), schemaVersion: 99 }) },
  });
  await assert.rejects(
    () => store.update((draft) => { draft.defaults.tier = "L4"; return draft; }),
    (error) => error.code === "STATE_SCHEMA_UNSUPPORTED",
  );
});

test("新建会话默认关闭，即使默认档位是高档位", async () => {
  const base = defaultState();
  base.consent = { accepted: true, policyVersion: POLICY_VERSION, acceptedAt: "x", revokedAt: null };
  base.defaults = { tier: "L4" };
  const mode = effectiveMode(base, "brand-new");
  assert.equal(mode.enabled, false);
  assert.equal(mode.tier, "L4");
});
test("条款指纹变了也要重新确认（政策版本没变也一样）", () => {
  const base = defaultState();
  base.consent = {
    accepted: true,
    policyVersion: POLICY_VERSION,
    termsVersion: TERMS_VERSION,
    termsHash: "deadbeef",
    acceptedAt: "x",
    revokedAt: null,
  };
  assert.equal(policyBlocked(base), true, "指纹对不上必须阻断");

  base.consent.termsHash = termsHash();
  assert.equal(policyBlocked(base), false, "指纹一致才放行");
});