# dsh-novel-adult 实现说明（DETAIL）

> 面向维护者。使用说明见 [README](../README.md)，版本变化见 [CHANGELOG](../CHANGELOG.md)。

## 运行时结构

```
profile ── cordis.patch.yml 注册 dsh-novel-adult 与 dsh-novel-adult/remote
             │
             ├── index.js  apply(ctx)
             │     ├── ctx.effect(() => ctx.tools.register(def)) × 4      设备级工具
             │     ├── ctx.on("agent/created")  → agent.ctx 注册 6 段提示词  每会话隔离
             │     ├── ctx.on("session/event")  → 当前会话的回合开始、回复与结束
             │     └── ctx.on("agent/disposed") → 清理 sessions 表
             │
             └── lib/
                   constants.js  档位 / 政策版本 / 段序号 / 错误码
                   state.js      state.json：原子写、写锁、损坏回退、会话裁剪
                   sessions.js   Agent 实例 → 可变模式对象（WeakMap）+ 同会话广播
                   prompt.js     创作边界、场景强度、写法简报、叙事技巧、作者要求、本轮场景
                   turn.js       临时要求、单次检查与中断状态
                   review.js     样本可视化数据、文风差异和不确定性提示
                   remote.js     面板服务、档案读写和会话快照
                   profile.js    工作区档案与修订检查
                   policy.js     年龄确定性校验 + 场景线索提示
                   tools.js      四个工具定义
```

## 为什么不用 Agent Preset

第三方 bundle 声明 `@deepseek-ai/dsh-agent-preset` 时，预设的子插件按**声明者的解析基准**加载（`mountPreset` → `prepareProfileEntries(ctx, plugins, ctx.baseUrl)`）。宿主自带的预设从安装目录解析，第三方包则从自己的包目录解析——`@deepseek-ai/*` 不在其中。想挂官方插件就得把 `@deepseek-ai/dsh-*` 作为依赖装进来，那会把第二份 `@deepseek-ai/cordis` 实例带进宿主进程，Service 身份不一致会炸。

改用 `agent.ctx`：`Agent.ctx` 是该 Agent 的作用域上下文，经它注册的 section 只对这个 Agent 生效，Agent 销毁自动回滚——这正是宿主 Agent Preset 内部使用的机制。能力等价，且比预设更细：**同一个会话中途就能切档**，不用新建会话。

## 身份与状态归属

- **内存态**以 Agent 对象为键（WeakMap）：同会话的两个 Agent 各持各的对象，互不覆盖。
- **持久化**以 sessionId 为键：写盘成功后同步所有已登记的 Agent。
- **blocked** 是设备级政策标记（未确认 / 政策版本不一致 / 确认被撤销），优先级高于 enabled，为真时段落文本直接返回空。

## 状态机（每会话）

```
off ──adult_mode({enabled:true})──▶ on(tier)
 ▲                                     │
 └──adult_mode({enabled:false})────────┘

设备级阻断条件包括未确认、政策版本过期、条款版本或指纹不匹配。
撤销成功后立即同步活动会话，再次确认后需手动开启。
```

角色校验失败**不改**任何全局状态；它是单次调用的结果。

## 单轮使用和版本

- 只有同一会话对象的 `turn/start` 能领取临时任务。装配和预览不消费任务。检查只取没有工具调用的 `assistant/message` 文本块，在匹配的 `turn/end` 成功后给出结果。
- DSH 按名字比较段落。空串更新使用 `replacement`，注销时使用 `retirement`。连续两轮使用相同内容时，回合编号使两次指令可区分。旧指令可能留在宿主历史中。
- 文风分析 1.1.0 按 40 字及以上统计长句。偏差建议的最低差值分别为平均句长 4 字、段长 18 字、对话 12 个百分点、长句 10 个百分点。长度项还需偏离样本至少 30%。这些阈值只用于筛选值得核对的指标。
- 档案新写入时保存最多 8 份平铺历史，旧文件没有历史时按空列表处理。恢复使用档案锁和预期版本，另存创建独立 ID。两者都在提交绑定前检查会话仍选用原档案。状态写入失败会尝试回滚档案文件。

## state.json

```json
{
  "schemaVersion": 1,
  "revision": 2,
  "policy": { "currentVersion": "1.1.0" },
  "consent": { "accepted": false, "policyVersion": null, "termsVersion": null, "termsHash": null, "acceptedAt": null, "revokedAt": null },
  "defaults": { "tier": "L1" },
  "sessions": { "<sessionId>": { "enabled": false, "tier": "L3", "updatedAt": "..." } },
  "updatedAt": "..."
}
```

写入顺序：拿进程内写锁 → 重新读 → 校验/规范化 → 变更 → `revision+1` → 裁剪 sessions → 写临时文件 → `fsync` → `rename`。

## 测试

`npm test`（`node --test`）：

- `state.test.mjs`：默认值、坏 JSON 备份、版本不支持、revision、并发、裁剪、写失败。
- `policy.test.mjs`：年龄解析、四种状态、批量聚合、场景线索提示。
- `prompt.test.mjs`：空/非空、四档差异、硬边界条款、注册六段与序号。
- `tools.test.mjs`：门禁、拒绝码、会话隔离、切档、撤销确认。
- `plugin.test.mjs`：apply 注册、agent/created 注入、两会话隔离、仅继承默认档位、销毁清理。

- `consistency.test.mjs` 覆盖回合、工作区、恢复、另存、并发、回滚与缓存一致性。
- `review.test.mjs` 覆盖分句、视角、低置信提示及手动对照输入边界。

前端交互回归可单独执行 `node scripts/sidebar-smoke.mjs`。测试环境需能解析 Playwright、React 19、React DOM 和 esbuild，并有 Microsoft Edge。脚本使用无头 Edge，临时目录和模拟 DSH 槽位，复用插件实际服务。运行时插件不依赖这些测试库。

## 不变量

1. P1 文本恒定，且永远声明「优先级最高」。
2. L4 不改变任何边界；提示词里不出现「绕过 / 解锁 / 不受限」。
3. 年龄缺失 = 未验证，不默认成年；校验结果不签发许可。
4. 拒绝分支只报类别，不给改法。
5. 设备状态写入 `$DSH_HOME/dsh-novel-adult/`。工作区档案写入 `.dsh-novel-adult/profiles/`。面板底色保存在浏览器本地。
