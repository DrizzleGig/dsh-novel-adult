// dsh-novel-adult 0.0.0 — 占位包
//
// 该版本只为在 npm / GitHub 上先行建包（插件市场要求包满 24 小时才能提交）。
// 目前不导出任何工具、面板或数据读写；正式实现见对应方案文档。
export const PACKAGE_NAME = "dsh-novel-adult";
export const PACKAGE_VERSION = "0.0.0";

export default function register() {
  // TODO: DSH 插件注册（Host 工具 + 右栏面板）。占位版本不注册任何能力。
  return { name: PACKAGE_NAME, version: PACKAGE_VERSION, placeholder: true };
}