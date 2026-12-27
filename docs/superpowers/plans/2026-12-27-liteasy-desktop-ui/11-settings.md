# UI-11 · 设置先显示当前值，出错后能就地修正

**父项** [桌面 UI 规格](../../specs/2026-12-27-liteasy-desktop-ui-spec.md) · S05、S08 · [执行约定](README.md)

**Blocked by** UI-08

**建议提交** `feat: 简化设置分组并保留错误恢复入口`

## 范围

沿 `layout/SettingsPane.tsx`、`features/settings/settingsNavigation.ts` 盘点分区。先处理 `ViewSettingsPanel` 和 `ModelConnectionPanel`，采用 `features/workbench/WorkbenchPage.tsx` 的 `SettingRow` 与 `descriptionMode`、`DisclosureSection`、`OptionPicker`。

## 验收

- [ ] 默认只突出分类、字段名、当前值和下一步。说明能按需查看。格式、权限、费用或数据风险等决定性条件仍在可见处。搜索命中折叠字段时能到达该项。
- [ ] 键盘修改值、切分类、返回、收起再展开，草稿和已选身份正确。空选项、加载失败和无权限时不显示虚假可用值，说明如何修复或返回。
- [ ] 用模拟连接依次展示等待、取消、失败和成功，禁止重复提交，失败可修正。不得把密钥、服务原始诊断或实现细节常驻在页面或证据中。
- [ ] 窄面板、双倍字号以及长中文和英文标签下操作仍可达。对照设置注册表列出尚未检查的分区与入口。

## 验证

浏览器 `settingsPage`、`readerSettingsV2`、`uiRefinement`、`uiLanguage`。记录搜索路径和实际保存、重开后的值。不要连接真实服务。
