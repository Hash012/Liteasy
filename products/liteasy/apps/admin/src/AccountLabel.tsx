import { useEffect, useState } from "react";
import type { AdminApiClient } from "./api";
import type { AccountIdentity } from "./types";

export function useAccountLabels(api: AdminApiClient, subjects: string[]): { accounts: Record<string, AccountIdentity>; partial: boolean } {
  const key = JSON.stringify([...new Set(subjects.filter(Boolean))].slice(0, 100));
  const [result, setResult] = useState<{ key: string; accounts: Record<string, AccountIdentity>; partial: boolean }>();
  useEffect(() => {
    const ids: string[] = JSON.parse(key);
    if (!ids.length || !api.resolveAccounts) return;
    const controller = new AbortController();
    void api.resolveAccounts(ids, controller.signal).then(({ accounts, partial }) => {
      if (!controller.signal.aborted) setResult({ key, accounts: Object.fromEntries(accounts.map((a) => [a.subjectId, a])), partial });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, accounts: {}, partial: true });
    });
    return () => controller.abort();
  }, [api, key]);
  return result?.key === key ? result : { accounts: {}, partial: false };
}

export function AccountLabel({ subject, account, fallback, onOpen }: {
  subject: string; account?: AccountIdentity; fallback?: string; onOpen?: (subject: string) => void;
}) {
  if (!subject) return <>—</>;
  return <span className="admin-account-label">
    {onOpen ? <a href={`#accounts/${encodeURIComponent(subject)}`} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onOpen(subject);
    }}>{account?.email ?? subject}</a> : <span>{account?.email ?? subject}</span>}
    {account?.nickname || fallback ? <small>{account?.nickname || fallback}</small> : null}
  </span>;
}
