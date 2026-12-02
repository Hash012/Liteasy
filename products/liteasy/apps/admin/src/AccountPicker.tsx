import { useEffect, useState } from "react";
import { Button, Field, Input, Spinner } from "@fluentui/react-components";
import type { AdminApiClient } from "./api";
import type { DirectoryAccount, DirectoryAccountStatus } from "./types";

export const accountStatusLabels: Record<DirectoryAccountStatus, string> = {
  active: "启用", disabled: "禁用", deleted: "已删除", deletion_pending: "删除待完成"
};

export function accountLabel(account: DirectoryAccount) {
  return account.email ?? `未填写邮箱（${account.subjectId}）`;
}

export function AccountPicker({ api, selected, excluded = [], recipients = false, adminsOnly = false, history = false, label, disabled, onSelect, onClear }: {
  api: AdminApiClient;
  selected?: DirectoryAccount;
  excluded?: string[];
  recipients?: boolean;
  adminsOnly?: boolean;
  history?: boolean;
  label?: string;
  disabled: boolean;
  onSelect: (account: DirectoryAccount) => void;
  onClear?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<{ accounts: DirectoryAccount[]; next: number | null }>();
  const [failed, setFailed] = useState(false);
  const search = query.trim();
  const canSearch = !selected && search.length >= (recipients ? 3 : 1);

  useEffect(() => {
    setPage(undefined);
    setFailed(false);
    if (!canSearch) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const request = recipients
        ? api.notificationRecipients(search, offset, controller.signal)
        : api.accounts({ q: search, offset, ...(adminsOnly ? { role: "platform_admin", status: "active" } : {}) }, controller.signal)
          .then((result) => adminsOnly ? {
            ...result,
            accounts: result.accounts.filter((account) => account.grants.some((grant) =>
              grant.role === "platform_admin" && grant.state === "active"))
          } : result);
      void request.then((result) => {
        if (!controller.signal.aborted) setPage(result);
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [adminsOnly, api, canSearch, offset, recipients, retry, search]);

  if (selected) return <div className="admin-inbox-actions">
    <span>{accountLabel(selected)} · {selected.nickname ?? "未填写昵称"} · {accountStatusLabels[selected.status]}</span>
    <Button type="button" disabled={disabled} onClick={onClear}>更换账号</Button>
  </div>;

  const options = page?.accounts.filter((account) => !excluded.includes(account.subjectId) &&
    (history || !["deleted", "deletion_pending"].includes(account.status))) ?? [];

  return <div className="admin-account-picker">
    <Field label={label ?? (recipients ? "搜索收件人" : adminsOnly ? "搜索受托管理员" : "搜索用户")}
      hint={recipients ? "至少输入 3 个字符，支持邮箱或完整 Subject ID。" : "输入邮箱、部分邮箱或完整 Subject ID。"}>
      <Input value={query} maxLength={320} disabled={disabled} onChange={(_, data) => {
        setQuery(data.value);
        if (data.value.trim() !== search || offset !== 0) setPage(undefined);
        setOffset(0);
      }} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
    </Field>
    {canSearch && failed && <div role="alert">账号目录暂不可用。 <Button type="button" disabled={disabled} onClick={() => setRetry((value) => value + 1)}>重试</Button></div>}
    {canSearch && !page && !failed && <Spinner size="tiny" label="正在查找账号…" />}
    {canSearch && page && <>
      {options.length === 0 && <p>本页没有可选账号。</p>}
      {options.length > 0 && <ul aria-label="匹配账号" className="admin-account-options">
        {options.map((account) => <li key={account.subjectId}>
          <Button type="button" appearance="subtle" disabled={disabled} onClick={() => {
            setQuery("");
            setPage(undefined);
            setOffset(0);
            onSelect(account);
          }}>{accountLabel(account)} · {account.nickname ?? "未填写昵称"} · {accountStatusLabels[account.status]}</Button>
        </li>)}
      </ul>}
      {page.next !== null && <Button type="button" disabled={disabled} onClick={() => {
        if (page.next !== null) {
          setOffset(page.next);
          setPage(undefined);
        }
      }}>继续查找</Button>}
    </>}
  </div>;
}
