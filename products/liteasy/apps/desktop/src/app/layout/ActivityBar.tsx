import { ActionButton as Button, StateIcon } from "../shared/ui/productPrimitives";
import { message } from "../shared/i18n/i18n";
import { useUiTranslation } from "../shared/i18n/useUiTranslation";
import { Tooltip } from "@fluentui/react-components";
import {
  BookFilled,
  BookRegular,
  NoteFilled,
  NoteRegular,
  BotFilled,
  BotRegular,
  FolderOpenFilled,
  FolderOpenRegular,
  MailFilled,
  MailRegular,
  PersonRegular,
  PersonFilled,
  SettingsFilled,
  SettingsRegular,
} from "@fluentui/react-icons";
import type { ReactElement, ReactNode } from "react";
import { dockItemMimeType } from "../features/dock/DockRegion";
import type { DockItemId } from "../features/dock/dock.types";
import { commandShortcut } from "../features/workbench/workbenchCommands";

const activityItems = [
  { icon: <BookRegular />, selected: <BookFilled />, get label() { return message("shell.library"); }, get tooltip() { return message("shell.library.tooltip", { shortcut: commandShortcut("library") }); }, view: "library" },
  { icon: <FolderOpenRegular />, selected: <FolderOpenFilled />, get label() { return message("shell.artifacts"); }, view: "artifact-library" },
  { icon: <NoteRegular />, selected: <NoteFilled />, get label() { return message("shell.notes"); }, get tooltip() { return message("shell.notesTooltip"); }, view: "notes" },
  { icon: <BotRegular />, selected: <BotFilled />, get label() { return message("shell.assistant"); }, get tooltip() { return message("shell.assistant.tooltip", { shortcut: commandShortcut("assistant") }); }, view: "assistant" },
  { icon: <MailRegular />, selected: <MailFilled />, get label() { return message("shell.inbox"); }, view: "inbox" },
  { icon: <PersonRegular />, get label() { return message("shell.profile"); }, view: "profile" },
  { icon: <SettingsRegular />, selected: <SettingsFilled />, get label() { return message("shell.settings"); }, get tooltip() { return message("shell.settings.tooltip", { shortcut: commandShortcut("settings") }); }, view: "settings" },
] as const satisfies readonly { icon: ReactElement; selected?: ReactElement; label: string; tooltip?: string; view: DockItemId }[];

export type ActivityView = typeof activityItems[number]["view"] | "help" | "board" | "extension-library";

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
        const active = item.view === activeView ||
          (item.view === "notes" && activeView === "board") ||
          (item.view === "settings" && (activeView === "help" || activeView === "extension-library"));
        const library = item.view === "library";
        const unread = item.view === "inbox" ? inboxUnreadCount : 0;
        const label = item.view === "profile" ? `${item.label} · ${accountSessionAvailable ? "已登录" : "未登录"}` :
          unread > 0 ? `${item.label} · ${message("shell.inboxUnread", { count: unread })}` : item.label;
        const tooltip = "tooltip" in item ? item.tooltip : label;
        // The profile glyph already conveys whether an account is signed in.
        const icon = item.view === "profile"
          ? (accountSessionAvailable ? <PersonFilled /> : item.icon)
          : <StateIcon active={active} rest={item.icon} selected={item.selected} />;
        return (
          <Tooltip content={tooltip} key={item.view} positioning="after" relationship="description">
            <Button
              appearance="subtle"
              aria-label={label}
              aria-pressed={active}
              className={`activity-button${active ? " active" : ""}`}
              icon={unread > 0 ? <>{icon}<span className="activity-unread-badge" aria-hidden="true">{unread > 99 ? "99+" : unread}</span></> : icon}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData(dockItemMimeType, item.view);
              }}
              onKeyDown={library ? (event) => { if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); onExpandLibrary?.(); } } : undefined}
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
