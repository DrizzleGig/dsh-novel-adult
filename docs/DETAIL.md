# dsh-novel-adult 实现说明（DETAIL）

> 面向维护者。用户向说明看 `README.md`；设计与验收看 `docs/方案-adult-2026-11-28.md`。

## 运行时结构

```
profile ── cordis.patch.yml 插入一行 dsh-novel-adult
             │
             ├── index.js  apply(ctx)
             │     ├── ctx.effect(() => ctx.tools.register(def)) × 4      设备级工具
             │     ├── ctx.on("agent/created")  → agent.ctx 注册 3 段提示词  每会话隔离
             │     └── ctx.on("agent/disposed") → 清理 sessions 表
             │
             └── lib/
                   constants.js  档位 / 政策版本 / 段序号 / 错误码
                   state.js      state.json：原子写、写锁、损坏回退、会话裁剪
                   sessions.js   Agent 实例 → 可变模式对象（WeakMap）+ 同会话广播
                   prompt.js     P1/P2/P3 文本 + registerAgentSections
                   policy.js     年龄确定性校验 + 场景线索提示
                   tools.js      四个工具定义
```

## 为什么不用 Agent Preset

第三方 bundle 声明 `@deepseek-ai/dsh-agent-preset` 时，预设的子插件按**声明者的解析基准**加载（`mountPreset` → `prepareProfileEntries(ctx, plugins, ctx.baseUrl)`）。宿主自带的预设从安装目录解析，第三方包则从自己的包目录解析——`@deepseek-ai/*` 不在其中。想挂官方插件就得把 `@deepseek-ai/dsh-*` 作为依赖装进来，那会把第二份 `@deepseek-ai/cordis` 实例带进宿主进程，Service 身份不一致会炸。

改用 `agent.ctx`：`Agent.ctx` 是该 Agent 的作用域上下文，经它注册的 section 只对这个 Agent 生效，Agent 销毁自动回滚——这正是宿主 Agent Preset 内部使用的机制。能力等价，且比预设更细：**同一个会话中途就能切档**，不用新建会话。

## 身份与状态归属

- **内存态**以 Agent 对象为键（WeakMap）：同会话的两个 Agent 各持各的对象，互不覆盖。
- **持久化**以 sessionId 为键：写盘成功后 roadcast 到该会话下所有 Agent，保证同会话内一致。
- **blocked** 是设备级政策标记（未确认 / 政策版本不一致 / 确认被撤销），优先级高于 enabled，为真时段落文本直接返回空。

## 状态机（每会话）

```
off ──adult_mode({enabled:true})──▶ on(tier)
 ▲                                     │
 └──adult_mode({enabled:false})────────┘

设备级阻断：consent 未确认 / policyVersion 与 POLICY_VERSION 不一致
  → 任何会话都不能启用；已登记的会话在下次 Agent 创建时读到 enabled=false
```

角色校验失败**不改**任何全局状态；它是单次调用的结果。

## state.json

```json
{
  "schemaVersion": 1,
  "revision": 2,
  "policy": { "currentVersion": "1.0.0" },
  "consent": { "accepted": true, "policyVersion": "1.0.0", "acceptedAt": "...", "revokedAt": null },
  "defaults": { "enabled": false, "tier": "L1" },
  "sessions": { "<sessionId>": { "enabled": true, "tier": "L3", "updatedAt": "..." } },
  "updatedAt": "..."
}
```

写入顺序：拿进程内写锁 → 重新读 → 校验/规范化 → 变更 → `revision+1` → 裁剪 sessions → 写临时文件 → `fsync` → `rename`。

## 测试

`npm test`（`node --test`）：

- `state.test.mjs`：默认值、坏 JSON 备份、版本不支持、revision、并发、裁剪、写失败。
- `policy.test.mjs`：年龄解析、四种状态、批量聚合、场景线索提示。
- `prompt.test.mjs`：空/非空、四档差异、硬边界条款、注册三段与序号。
- `tools.test.mjs`：门禁、拒绝码、会话隔离、切档、撤销确认。
- `plugin.test.mjs`：apply 注册、agent/created 注入、两会话隔离、新会话继承默认、销毁清理。

## 不变量

1. P1 文本恒定，且永远声明「优先级最高」。
2. L4 不改变任何边界；提示词里不出现「绕过 / 解锁 / 不受限」。
3. 年龄缺失 = 未验证，不默认成年；校验结果不签发许可。
4. 拒绝分支只报类别，不给改法。
5. 只写 `$DSH_HOME/dsh-novel-adult/`。
