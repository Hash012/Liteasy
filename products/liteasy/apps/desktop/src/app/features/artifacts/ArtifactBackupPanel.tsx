import { Button, Checkbox, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { useState } from "react";
import type { ArtifactCloudBackup, BackupEntry } from "./artifactCloudBackup";

export function ArtifactBackupPanel({ backup, status, restore, flush }: {
  backup: ArtifactCloudBackup;
  status: string;
  restore: (entry: BackupEntry) => Promise<string>;
  flush: () => void;
}) {
  const [enabled, setEnabled] = useState(backup.enabled);
  const [items, setItems] = useState<BackupEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await work(); } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  async function page(after = "") {
    const result = await backup.list(after);
    setItems((current) => after ? [...current, ...result.items] : result.items);
    setCursor(result.next);
    if (!after) setSelected([]);
    if (!result.items.length && !after) setMessage("当前账号没有可恢复的云端产物。");
  }
  return <section aria-label="AI 产物云备份">
    <p>开启后会备份新增和更新的产物，包括正文、结构、引用及已有摘录或图片。单份产物最多 12 MiB。删除本地副本会保留云备份。恢复云端产物需要联网和有效登录。</p>
    <Checkbox label="自动备份到 Liteasy" checked={enabled} disabled={busy} onChange={(_, data) => {
      void run(async () => {
        backup.setEnabled(data.checked === true);
        setEnabled(backup.enabled());
        flush();
      });
    }} />
    <Button disabled={busy} onClick={() => void run(() => page())}>从云端恢复</Button>
    {items.length > 0 && <ul>{items.map((entry) => <li key={entry.artifactId}>
      <Checkbox label={entry.title} checked={selected.includes(entry.artifactId)} disabled={busy} onChange={(_, data) =>
        setSelected((current) => data.checked ? [...current, entry.artifactId] : current.filter((id) => id !== entry.artifactId))} />
    </li>)}</ul>}
    {cursor && <Button disabled={busy} onClick={() => void run(() => page(cursor))}>加载更多</Button>}
    {selected.length > 0 && <Button appearance="primary" disabled={busy} onClick={() => void run(async () => {
      const results: string[] = [];
      for (const entry of items.filter((item) => selected.includes(item.artifactId))) {
        try { results.push(await restore(entry)); }
        catch (error) { results.push(`${entry.title}：${error instanceof Error ? error.message : String(error)}`); }
      }
      setMessage(results.join("。"));
    })}>恢复所选产物</Button>}
    {(status || message) && <MessageBar><MessageBarBody>{[status, message].filter(Boolean).join("。")}</MessageBarBody></MessageBar>}
  </section>;
}
