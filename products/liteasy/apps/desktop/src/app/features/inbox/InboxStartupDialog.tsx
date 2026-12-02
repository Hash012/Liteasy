import { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle } from "@fluentui/react-components";
import type { InboxStartupReminder } from "./inboxClient";
import "./inbox.css";

export function InboxStartupDialog({ reminders, onClose, onView }: {
  reminders: InboxStartupReminder[];
  onClose: () => void;
  onView: () => void;
}) {
  return <Dialog open onOpenChange={(_, data) => { if (!data.open) onClose(); }}>
    <DialogSurface className="inbox-startup-surface">
      <DialogBody>
        <DialogTitle>站内信提醒</DialogTitle>
        <DialogContent className="inbox-startup-content">
          <ul className="inbox-list">
            {reminders.map((notice) => <li key={notice.id}>
              <div className="inbox-startup-heading">
                <strong className="inbox-item-title">{notice.title}</strong>
                <Badge appearance="outline">{notice.tag}</Badge>
                <time dateTime={notice.publishedAt}>{new Date(notice.publishedAt).toLocaleString()}</time>
              </div>
              <p className="inbox-body">{notice.body}</p>
            </li>)}
          </ul>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>关闭提醒</Button>
          <Button appearance="primary" onClick={onView}>查看站内信</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>;
}
