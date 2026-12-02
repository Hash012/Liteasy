import { useEffect, useState } from "react";
import { Button, Dropdown, Field, Input, Option, Spinner } from "@fluentui/react-components";
import { accountLabel, AccountPicker } from "./AccountPicker";
import type { AdminApiClient } from "./api";
import type { DirectoryAccount, LibraryTarget, OrganizationSearchResult } from "./types";

function OrganizationPicker({ api, disabled, onSelect }: {
  api: AdminApiClient;
  disabled: boolean;
  onSelect: (organization: OrganizationSearchResult) => void;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState<{ organizations: OrganizationSearchResult[]; next: number | null }>();
  const [error, setError] = useState(false);
  const search = query.trim();
  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api.searchOrganizations(search, offset, controller.signal).then((result) => {
        if (!controller.signal.aborted) setPage(result);
      }).catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, search, offset, retry]);

  return <div className="admin-account-picker">
    <Field label="搜索组织" hint="输入组织名称或完整组织 ID。">
      <Input disabled={disabled} maxLength={300} value={query} onChange={(_, data) => {
        if (data.value.trim() !== search) {
          setOffset(0);
          setPage(undefined);
          setError(false);
        }
        setQuery(data.value);
      }} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
    </Field>
    {search && error && <div role="alert">组织目录暂不可用。 <Button type="button" onClick={() => {
      setError(false);
      setRetry((current) => current + 1);
    }}>重试</Button></div>}
    {search && !page && !error && <Spinner size="tiny" label="正在查找组织…" />}
    {search && page && <>
      {!page.organizations.length && <p>没有匹配的组织。</p>}
      <ul aria-label="匹配组织" className="admin-account-options">
        {page.organizations.map((organization) => <li key={organization.organizationId}>
          <Button type="button" appearance="subtle" disabled={disabled || organization.status !== "active"}
            onClick={() => onSelect(organization)}>
            {organization.name} · {organization.organizationId} · {({ active: "启用", suspended: "暂停", deleted: "已删除" })[organization.status]}
          </Button>
        </li>)}
      </ul>
      {page.next !== null && <Button type="button" disabled={disabled} onClick={() => {
        if (page.next !== null) { setOffset(page.next); setPage(undefined); }
      }}>继续查找</Button>}
    </>}
  </div>;
}

export function LibraryTargetPicker({ api, disabled, target, onChange }: {
  api: AdminApiClient;
  disabled: boolean;
  target: LibraryTarget | null;
  onChange: (target: LibraryTarget | null) => void;
}) {
  const [scopeType, setScopeType] = useState<LibraryTarget["scopeType"]>(target?.scopeType ?? "user");
  const [account, setAccount] = useState<DirectoryAccount>();
  return <div className="admin-form">
    <Field label="文献库类型">
      <Dropdown aria-label="文献库类型" disabled={disabled} value={scopeType === "user" ? "个人文献库" : "组织文献库"}
        selectedOptions={[scopeType]} onOptionSelect={(_, data) => {
          const type = data.optionValue;
          if ((type === "user" || type === "organization") && type !== scopeType) {
            setScopeType(type);
            setAccount(undefined);
            onChange(null);
          }
        }}>
        <Option value="user">个人文献库</Option>
        <Option value="organization">组织文献库</Option>
      </Dropdown>
    </Field>
    {scopeType === "user" && (!target || account) ? <AccountPicker api={api} disabled={disabled}
      selected={account} onSelect={(selected) => {
        setAccount(selected);
        onChange({ scopeType: "user", scopeId: selected.subjectId, label: accountLabel(selected) });
      }} onClear={() => { setAccount(undefined); onChange(null); }} />
      : target ? <div className="admin-inbox-actions"><span>{target.label} · {target.scopeId}</span>
        <Button type="button" disabled={disabled} onClick={() => onChange(null)}>更换文献库</Button></div>
        : <OrganizationPicker api={api} disabled={disabled} onSelect={(organization) =>
          onChange({ scopeType: "organization", scopeId: organization.organizationId, label: organization.name })} />}
  </div>;
}
