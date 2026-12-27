import { ActionButton as Button } from "../shared/ui/productPrimitives";
import { getRecoveryRuntime } from "../features/local-recovery/runtimeProfile";
import { useLayoutEffect, useRef, useState } from "react";
import { Menu, MenuItem, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, Toolbar, Tooltip, useRestoreFocusTarget } from "@fluentui/react-components";
import { ArrowLeftRegular, ArrowRightRegular, HistoryRegular, MoreHorizontalRegular, PanelLeftRegular, SearchRegular, SettingsRegular, SubtractRegular, SquareRegular, SquareMultipleRegular, DismissRegular } from "@fluentui/react-icons";
import type { ToolbarAction, WorkspaceToolbarState, WindowControlsState } from "../features/workspace/workspaceShell.types";
import "../styles/workspaceShell.css";
import { commandShortcut } from "../features/workbench/workbenchCommands";

function actionIcon(icon: ToolbarAction["icon"]) {
  if (icon === "search") return <SearchRegular />;
  if (icon === "layout") return <PanelLeftRegular />;
  if (icon === "settings") return <SettingsRegular />;
  return undefined;
}

function ActionMenuItems({ actions }: { actions: ToolbarAction[] }) {
  const checkedValues = Object.fromEntries(actions.filter((action) => action.checked !== undefined).map((action) => [action.id, action.checked ? ["visible"] : []]));
  return <MenuList checkedValues={checkedValues}>{actions.map((action) => action.children?.length ? (
    <Menu key={action.id}>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={actionIcon(action.icon)}>{action.label}</MenuItem>
      </MenuTrigger>
      <MenuPopover><ActionMenuItems actions={action.children} /></MenuPopover>
    </Menu>
  ) : action.checked !== undefined ? (
    <MenuItemCheckbox key={action.id} name={action.id} value="visible" onClick={action.onSelect}>
      {action.label}
    </MenuItemCheckbox>
  ) : <MenuItem key={action.id} icon={actionIcon(action.icon)} onClick={action.onSelect}>{action.label}</MenuItem>)}</MenuList>;
}

function ActionButton({ action }: { action: ToolbarAction }) {
  const button = <Button className="shell-icon-button" appearance="subtle" aria-label={action.label} icon={actionIcon(action.icon)} onClick={action.children ? undefined : action.onSelect} />;
  return action.children?.length ? (
    <Menu>
      <MenuTrigger disableButtonEnhancement><Tooltip content={action.label} relationship="description">{button}</Tooltip></MenuTrigger>
      <MenuPopover><ActionMenuItems actions={action.children} /></MenuPopover>
    </Menu>
  ) : <Tooltip content={action.label} relationship="description">{button}</Tooltip>;
}

export function WorkspaceCommandBar({ state, windowControls, onOpenAi, onOpenSearch }: { state: WorkspaceToolbarState; windowControls?: WindowControlsState; onOpenAi?: () => void; onOpenSearch?: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const restoreAiFocus = useRestoreFocusTarget();
  const restoreSearchFocus = useRestoreFocusTarget();
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    setWidth(element.clientWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const actions = state.actions ?? [];
  const compact = width > 0 && width < (windowControls?.customTitleBar ? 540 : 420);
  const collapseAi = compact && width < 400;
  const compactActions: ToolbarAction[] = [];
  if (compact) {
    if (state.canGoForward && state.onGoForward) compactActions.push({ id: "shell-forward", label: "前进", onSelect: state.onGoForward });
    if (state.onOpenPageHistory) compactActions.push({ id: "shell-history", label: "页面历史", onSelect: state.onOpenPageHistory });
    if (onOpenAi && collapseAi) compactActions.push({ id: "shell-ai", label: "AI 工作台", onSelect: onOpenAi });
  }
  // Reserve navigation, overflow, and a readable title before allocating commands.
  const capacity = Math.max(0, Math.floor((width - (onOpenSearch ? 650 : 350) - (state.onOpenPageHistory ? 32 : 0) - (onOpenAi ? 64 : 0) - (windowControls?.customTitleBar ? 138 : 0)) / 38));
  const visibleIds = new Set([...actions].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)).slice(0, capacity).map((action) => action.id));
  const overflow = [...compactActions, ...actions.filter((action) => !visibleIds.has(action.id)), ...(state.overflowActions ?? [])];
  const recovery = getRecoveryRuntime();
  const title = [...(state.breadcrumb?.map((item) => item.label) ?? []), state.title].filter(Boolean).join(" / ");
  // Tauri hit-tests the event target, so each non-interactive surface needs the marker.
  const dragRegion = windowControls?.customTitleBar ? true : undefined;
  return (
    <Toolbar ref={root} data-compact={compact || undefined} data-tauri-drag-region={dragRegion} aria-label="工作区命令栏" className={`workspace-command-bar${onOpenSearch ? " has-global-search" : ""}`}>
      <div className="shell-command-wing shell-command-wing-start" data-tauri-drag-region={dragRegion}>
      <div className="shell-navigation" data-tauri-drag-region={dragRegion}>
        <Tooltip content="后退" relationship="description"><Button className="shell-icon-button" appearance="subtle" aria-label="后退" disabled={!state.canGoBack} icon={<ArrowLeftRegular />} onClick={state.onGoBack} /></Tooltip>
        {!compact ? <Tooltip content="前进" relationship="description"><Button className="shell-icon-button" appearance="subtle" aria-label="前进" disabled={!state.canGoForward} icon={<ArrowRightRegular />} onClick={state.onGoForward} /></Tooltip> : null}
        {!compact && state.onOpenPageHistory ? <Tooltip content={`页面历史 · ${commandShortcut("page-history")}`} relationship="description"><Button className="shell-icon-button" appearance="subtle" aria-label="页面历史" icon={<HistoryRegular />} onClick={state.onOpenPageHistory} /></Tooltip> : null}
      </div>
      <div className="shell-workspace-title" data-tauri-drag-region={dragRegion} title={recovery ? `隔离恢复资料 · 离线 / ${title}` : title}>{recovery ? "隔离恢复资料 · 离线" : !compact && windowControls?.customTitleBar && title ? `Liteasy · ${title}` : title || "Liteasy"}</div>
      </div>
      {onOpenSearch ? <Tooltip content={`搜索工作区 · ${commandShortcut("global-search")}`} relationship="description"><Button {...restoreSearchFocus} appearance="outline" className="shell-global-search" data-tour="global-search" icon={<SearchRegular />} aria-label="搜索工作区" title={`搜索工作区 · ${commandShortcut("global-search")}`} onClick={onOpenSearch}><span className="shell-global-search-label">搜索工作区</span><kbd>{commandShortcut("global-search")}</kbd></Button></Tooltip> : null}
      <div className="shell-command-wing shell-command-wing-end" data-tauri-drag-region={dragRegion}>
      <div className="shell-commands" data-tauri-drag-region={dragRegion}>
        {onOpenAi && !collapseAi ? <Tooltip content="选择论文并使用 AI 能力" relationship="description"><Button {...restoreAiFocus} appearance="primary" className="shell-ai-button" data-tour="ai-workbench" aria-label="AI 工作台" onClick={onOpenAi}>AI</Button></Tooltip> : null}
        {actions.filter((action) => visibleIds.has(action.id)).map((action) => <ActionButton key={action.id} action={action} />)}
        {overflow.length > 0 ? <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content="更多工作区操作" relationship="description"><Button className="shell-icon-button" appearance="subtle" aria-label="更多工作区操作" icon={<MoreHorizontalRegular />} /></Tooltip>
          </MenuTrigger>
          <MenuPopover><ActionMenuItems actions={overflow} /></MenuPopover>
        </Menu> : null}
      </div>
      {windowControls?.error ? <span role="alert" className="shell-window-error" data-tauri-drag-region={dragRegion}>{windowControls.error}</span> : null}
      {windowControls?.customTitleBar ? <div className="shell-window-controls" data-tauri-drag-region={dragRegion} role="group" aria-label="窗口控制">
        <Tooltip content="最小化窗口" relationship="description"><Button appearance="subtle" aria-label="最小化窗口" icon={<SubtractRegular />} onClick={windowControls.minimize} /></Tooltip>
        <Tooltip content={windowControls.maximized ? "还原窗口" : "最大化窗口"} relationship="description"><Button appearance="subtle" aria-label={windowControls.maximized ? "还原窗口" : "最大化窗口"} icon={windowControls.maximized ? <SquareMultipleRegular /> : <SquareRegular />} onClick={windowControls.toggleMaximize} /></Tooltip>
        <Tooltip content="关闭窗口" relationship="description"><Button className="shell-window-close" appearance="subtle" aria-label="关闭窗口" icon={<DismissRegular />} onClick={windowControls.close} /></Tooltip>
      </div> : null}
      </div>
    </Toolbar>
  );
}
