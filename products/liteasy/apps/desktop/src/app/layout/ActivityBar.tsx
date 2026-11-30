import { ActionButton as Button } from "../shared/ui/productPrimitives";
import { message } from "../shared/i18n/i18n";
import { useUiTranslation } from "../shared/i18n/useUiTranslation";
import { Tooltip } from "@fluentui/react-components";
import {
  AppsListRegular,
  BookRegular,
  BeakerRegular,
  NoteRegular,
  BotRegular,
  FolderOpenRegular,
  MailRegular,
  PeopleRegular,
  PersonRegular,
  PersonFilled,
  QuestionCircleRegular,
  SettingsRegular,
  WhiteboardRegular,
} from "@fluentui/react-icons";
import type { ReactElement, ReactNode } from "react";
import { dockItemMimeType } from "../features/dock/DockRegion";
import type { DockItemId } from "../features/dock/dock.types";
import { commandShortcut } from "../features/workbench/workbenchCommands";

const activityItems = [
  { icon: <BookRegular />, get label() { return message("shell.library"); }, get tooltip() { return message("shell.library.tooltip", { shortcut: commandShortcut("library") }); }, view: "library" },
  { icon: <FolderOpenRegular />, get label() { return message("shell.artifacts"); }, view: "artifact-library" },
  { icon: <PeopleRegular />, get label() { return message("shell.organization"); }, view: "organization" },
  { icon: <PersonRegular />, get label() { return message("shell.profile"); }, view: "profile" },
  { icon: <MailRegular />, get label() { return message("shell.inbox"); }, view: "inbox" },
  { icon: <SettingsRegular />, get label() { return message("shell.settings"); }, get tooltip() { return message("shell.settings.tooltip", { shortcut: commandShortcut("settings") }); }, view: "settings" },
  { icon: <NoteRegular />, get label() { return message("shell.notes"); }, get tooltip() { return message("shell.notesTooltip"); }, view: "notes" },
  { icon: <BeakerRegular />, label: "研究工作台", view: "research" },
  { icon: <BotRegular />, label: "Agent", get tooltip() { return message("shell.assistant.tooltip", { shortcut: commandShortcut("assistant") }); }, view: "assistant" },
  { icon: <QuestionCircleRegular />, get label() { return message("shell.help"); }, get tooltip() { return message("shell.helpTooltip"); }, view: "help" },
  { icon: <AppsListRegular />, label: "扩展", view: "extension-library" },
  { icon: <WhiteboardRegular />, label: "研究白板", view: "board" },
] as const satisfies readonly { icon: ReactElement; label: string; tooltip?: string; view: DockItemId }[];

export type ActivityView = typeof activityItems[number]["view"];

type ActivityBarProps = {
  activeView: string | undefined;
  accountSessionAvailable?: boolean;
  inboxUnreadCount?: number;
  layoutControls?: ReactNode;
  onExpandLibrary?: () => void;
  onSelectView: (view: ActivityView) => void;
};

export function ActivityBar({
  activeView,
  accountSessionAvailable = true,
  inboxUnreadCount = 0,
  layoutControls,
  onExpandLibrary,
  onSelectView,
}: ActivityBarProps) {
  useUiTranslation();
  return (
    <nav aria-label={message("shell.navigation")} className="activity-bar">
      {activityItems.map((item) => {
        const active = item.view === activeView;
        const library = item.view === "library";
        const unread = item.view === "inbox" ? inboxUnreadCount : 0;
        const label = item.view === "profile" ? `${item.label} · ${accountSessionAvailable ? "已登录" : "未登录"}` :
          unread > 0 ? `${item.label} · ${message("shell.inboxUnread", { count: unread })}` : item.label;
        const tooltip = "tooltip" in item ? item.tooltip : item.view === "board" && active ? "关闭研究白板" : label;
        const draggable = item.view !== "extension-library";
        const icon = item.view === "profile" && accountSessionAvailable ? <PersonFilled /> : item.icon;
        return (
          <Tooltip content={tooltip} key={item.view} positioning="after" relationship="description">
            <Button
              appearance="subtle"
              aria-label={label}
              aria-pressed={active}
              className={`activity-button${active ? " active" : ""}`}
              icon={unread > 0 ? <>{icon}<span className="activity-unread-badge" aria-hidden="true">{unread > 99 ? "99+" : unread}</span></> : icon}
              draggable={draggable}
              onDragStart={draggable ? (event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(dockItemMimeType, item.view);
              } : undefined}
              onKeyDown={library ? (event) => { if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); onExpandLibrary?.(); } } : undefined}
              onDoubleClick={library ? (event) => { event.preventDefault(); onExpandLibrary?.(); } : undefined}
              onClick={(event) => { if (!library || event.detail <= 1) onSelectView(item.view); }}
              type="button"
            />
          </Tooltip>
        );
      })}
      {layoutControls}
    </nav>
  );
}
