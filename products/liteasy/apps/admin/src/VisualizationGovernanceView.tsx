import { AccountPicker } from "./AccountPicker";
import { AccountLabel, useAccountLabels } from "./AccountLabel";
import type { DirectoryAccount } from "./types";
import { useEffect, useState, type FormEvent } from "react";
import {
  Button,
  Dropdown,
  Option,
  Checkbox,
  Field,
  Input,
  Spinner,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Tooltip
} from "@fluentui/react-components";
import {
  ArrowSyncRegular,
  DataUsageSettingsRegular,
  SaveRegular
} from "@fluentui/react-icons";
import { AdminApiError, type AdminApiClient } from "./api";
import type {
  AdminPrincipal,
  VisualizationEntitlement,
  VisualizationModality,
  VisualizationQuotaPolicy,
  VisualizationUsageRow,
  VisualizationAuditRow
} from "./types";

const modalities: VisualizationModality[] = [
  "semantic_graph", "circuit", "physics_diagram", "biology_structure", "geometry_2d",
  "function_plot", "geometry_3d", "physics_process", "reaction_process", "raster_illustration"
];

function errorMessage(error: unknown) {
  if (error instanceof AdminApiError) return `${error.message}${error.traceId ? ` (${error.traceId})` : ""}`;
  return error instanceof Error ? error.message : "请求失败。";
}

function date(value: string | null) {
  return value ? new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "-";
}

function integer(value: string, fallback = 0) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function VisualizationGovernanceView({ api, principal }: {
  api: AdminApiClient;
  principal: (AdminPrincipal & { authenticationFresh?: boolean }) | null;
}) {
  const [policies, setPolicies] = useState<VisualizationQuotaPolicy[]>([]);
  const [usage, setUsage] = useState<VisualizationUsageRow[]>([]);
  const [audit, setAudit] = useState<VisualizationAuditRow[]>([]);
  const labels = useAccountLabels(api, [...policies.map((policy) => policy.subjectId), ...usage.map((row) => row.subjectId)]);
  const [subjectIdAccount, setSubjectIdAccount] = useState<DirectoryAccount>();
  const subjectId = subjectIdAccount?.subjectId ?? "";
  const [entitlement, setEntitlement] = useState<VisualizationEntitlement | null>(null);
  const [entitlementSubject, setEntitlementSubject] = useState<string | null>(null);
  const [policySubjectAccount, setPolicySubjectAccount] = useState<DirectoryAccount>();
  const policySubject = policySubjectAccount?.subjectId ?? "";
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, { dailyUnits: number; monthlyUnits: number; maxConcurrency: number; timezone: string; reason: string }>>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ intent: "error" | "success"; message: string } | null>(null);
  const [usageSubjectFilterAccount, setUsageSubjectFilterAccount] = useState<DirectoryAccount>();
  const usageSubjectFilter = usageSubjectFilterAccount?.subjectId ?? "";
  const [auditSubjectFilterAccount, setAuditSubjectFilterAccount] = useState<DirectoryAccount>();
  const auditSubjectFilter = auditSubjectFilterAccount?.subjectId ?? "";
  const [auditActionFilter, setAuditActionFilter] = useState("");
  const [auditFromFilter, setAuditFromFilter] = useState("");
  const [auditToFilter, setAuditToFilter] = useState("");

  const authorized = Boolean(principal?.roles.includes("platform_admin"));
  const mutationAuthorized = authorized && principal?.authenticationFresh !== false;

  async function load() {
    if (!authorized) return;
    setLoading(true);
    setNotice(null);
    try {
      const [policyResult, usageResult, auditResult] = await Promise.all([
        api.listVisualizationQuotaPolicies({ limit: 200 }),
        api.listVisualizationUsage({ limit: 50, ...(usageSubjectFilter.trim() ? { subjectId: usageSubjectFilter.trim() } : {}) }),
        api.listVisualizationAudit({
          limit: 50,
          ...(auditActionFilter.trim() ? { action: auditActionFilter.trim() } : {}),
          ...(auditFromFilter ? { from: auditFromFilter } : {}),
          ...(auditSubjectFilter.trim() ? { subjectId: auditSubjectFilter.trim() } : {}),
          ...(auditToFilter ? { to: auditToFilter } : {})
        })
      ]);
      setPolicies(policyResult.policies);
      setUsage(usageResult.rows);
      setAudit(auditResult.rows);
    } catch (error) {
      setNotice({ intent: "error", message: errorMessage(error) });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [authorized, api]);

  async function queryEntitlement(event: FormEvent) {
    event.preventDefault();
    if (!subjectId.trim()) return;
    setEntitlement(null);
    setEntitlementSubject(null);
    setBusy(true);
    try {
      const result = await api.getVisualizationEntitlement({ subjectId: subjectId.trim() });
      setEntitlement(result.entitlement);
      setEntitlementSubject(subjectId.trim());
    } catch (error) {
      setNotice({ intent: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function saveEntitlement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mutationAuthorized || !entitlement || !entitlementSubject) return;
    setBusy(true);
    try {
      const data = new FormData(event.currentTarget);
      const result = await api.setVisualizationEntitlement({
        allowed: entitlement.allowed,
        allowedModalities: entitlement.allowedModalities,
        expectedRevision: entitlement.revision,
        explicitRequestsAllowed: entitlement.explicitRequestsAllowed,
        reason: String(data.get("reason") || "管理员控制面板更新"),
        subjectId: entitlementSubject
      });
      setEntitlement(result.entitlement);
      setNotice({ intent: "success", message: "可视化授权已保存。" });
    } catch (error) {
      setNotice({ intent: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function savePolicy(policy: VisualizationQuotaPolicy) {
    if (!mutationAuthorized) return;
    setBusy(true);
    try {
      const data = policyDrafts[policy.subjectId] ?? {
        dailyUnits: policy.dailyUnits,
        monthlyUnits: policy.monthlyUnits,
        maxConcurrency: policy.maxConcurrency,
        timezone: policy.timezone,
        reason: policy.reason || "管理员控制面板更新"
      };
      const result = await api.setVisualizationQuotaPolicy({
        dailyUnits: integer(String(data.dailyUnits), policy.dailyUnits),
        expectedRevision: policy.revision,
        maxConcurrency: Math.max(1, integer(String(data.maxConcurrency), policy.maxConcurrency)),
        monthlyUnits: integer(String(data.monthlyUnits), policy.monthlyUnits),
        reason: String(data.reason || "管理员控制面板更新"),
        subjectId: policy.subjectId,
        timezone: String(data.timezone || policy.timezone)
      });
      setPolicies((current) => current.map((item) => item.subjectId === policy.subjectId ? result.policy : item));
      setNotice({ intent: "success", message: "配额策略已保存。" });
    } catch (error) {
      setNotice({ intent: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function queryPolicy(event: FormEvent) {
    event.preventDefault();
    const subject = policySubject.trim();
    if (!subject) return;
    setBusy(true);
    try {
      const result = await api.listVisualizationQuotaPolicies({ limit: 1, subjectId: subject });
      if (result.policies[0]) {
        setPolicies((current) => [result.policies[0], ...current.filter((item) => item.subjectId !== subject)]);
      } else {
        setPolicies((current) => [{
          dailyUnits: 0,
          maxConcurrency: 1,
          monthlyUnits: 0,
          reason: "管理员创建可视化配额策略",
          revision: 0,
          subjectId: subject,
          timezone: "UTC",
          updatedAt: null,
          updatedBy: principal?.subjectId ?? ""
        }, ...current.filter((item) => item.subjectId !== subject)]);
      }
    } catch (error) {
      setNotice({ intent: "error", message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  if (!authorized) {
    return <div className="admin-empty" role="status">需要平台管理员角色。可视化管理不可用。</div>;
  }

  return (
    <div className="admin-view visualization-governance">
      <div className="admin-control-heading">
        <DataUsageSettingsRegular aria-hidden />
        <Tooltip content="刷新可视化管理数据" relationship="label">
          <Button aria-label="刷新可视化管理" disabled={loading || busy} icon={<ArrowSyncRegular />} onClick={() => void load()} />
        </Tooltip>
      </div>
      {notice ? <div className={`admin-notice admin-notice-${notice.intent}`} role="status">{notice.message}</div> : null}
      {loading ? <div className="admin-progress"><Spinner label="正在加载" /></div> : null}
      {!loading ? <>
        <section className="admin-section"><h2>用户授权</h2><form className="admin-filter" onSubmit={queryEntitlement}><AccountPicker label="搜索授权用户" api={api} selected={subjectIdAccount} disabled={busy}
          onSelect={(account) => { setSubjectIdAccount(account); setEntitlement(null); setEntitlementSubject(null); }}
          onClear={() => { setSubjectIdAccount(undefined); setEntitlement(null); setEntitlementSubject(null); }} />
          <Button appearance="primary" disabled={busy || !subjectId} type="submit">查询</Button></form>
          {entitlement ? <form className="admin-form visualization-editor" onSubmit={saveEntitlement}>
            <Switch checked={entitlement.allowed} disabled={!mutationAuthorized || entitlementSubject !== subjectId.trim()} label="允许生成" onChange={(_, data) => setEntitlement({ ...entitlement, allowed: data.checked })} />
            <Switch checked={entitlement.explicitRequestsAllowed} disabled={!mutationAuthorized || entitlementSubject !== subjectId.trim()} label="允许显式请求" onChange={(_, data) => setEntitlement({ ...entitlement, explicitRequestsAllowed: data.checked })} />
            <fieldset className="visualization-modalities"><legend>允许的模态</legend>{modalities.map((modality) => <Checkbox disabled={!mutationAuthorized || entitlementSubject !== subjectId.trim()} checked={entitlement.allowedModalities.includes(modality)} key={modality} label={modality} onChange={(_, data) => setEntitlement({ ...entitlement, allowedModalities: data.checked ? [...entitlement.allowedModalities, modality] : entitlement.allowedModalities.filter((item) => item !== modality) })} />)}</fieldset>
            <Field label="原因"><Input name="reason" defaultValue="管理员控制面板更新" /></Field><Button appearance="primary" disabled={busy || !mutationAuthorized || entitlementSubject !== subjectId.trim()} icon={<SaveRegular />} type="submit">保存</Button>
          </form> : null}
        </section>

        <section className="admin-section"><h2>配额策略</h2><form className="admin-filter" onSubmit={queryPolicy}><AccountPicker label="搜索配额用户" api={api} selected={policySubjectAccount} disabled={busy}
          onSelect={setPolicySubjectAccount} onClear={() => setPolicySubjectAccount(undefined)} />
          <Button appearance="secondary" disabled={busy || !policySubject} type="submit">查询配额</Button></form><div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>用户</TableHeaderCell><TableHeaderCell>每日</TableHeaderCell><TableHeaderCell>每月</TableHeaderCell><TableHeaderCell>并发</TableHeaderCell><TableHeaderCell>时区</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHeader><TableBody>{policies.map((policy) => { const draft = policyDrafts[policy.subjectId] ?? { dailyUnits: policy.dailyUnits, monthlyUnits: policy.monthlyUnits, maxConcurrency: policy.maxConcurrency, timezone: policy.timezone, reason: policy.reason || "管理员控制面板更新" }; const update = (key: keyof typeof draft, value: string) => setPolicyDrafts((current) => ({ ...current, [policy.subjectId]: { ...draft, [key]: key === "timezone" || key === "reason" ? value : integer(value, Number(draft[key])) } })); return <TableRow key={policy.subjectId}><TableCell><AccountLabel subject={policy.subjectId} account={labels.accounts[policy.subjectId]} /><br /><small>修订 {policy.revision}</small></TableCell><TableCell><Input aria-label={`${policy.subjectId} 每日配额`} value={String(draft.dailyUnits)} onChange={(_, data) => update("dailyUnits", data.value)} type="number" min={0} /></TableCell><TableCell><Input aria-label={`${policy.subjectId} 每月配额`} value={String(draft.monthlyUnits)} onChange={(_, data) => update("monthlyUnits", data.value)} type="number" min={0} /></TableCell><TableCell><Input aria-label={`${policy.subjectId} 并发限制`} value={String(draft.maxConcurrency)} onChange={(_, data) => update("maxConcurrency", data.value)} type="number" min={1} /></TableCell><TableCell><Dropdown aria-label={`${policy.subjectId} 时区`} selectedOptions={[draft.timezone]} value={draft.timezone} onOptionSelect={(_, data) => { if (data.optionValue) update("timezone", data.optionValue); }}>{["UTC", "Asia/Shanghai", "America/Los_Angeles", "Europe/London"].map((zone) => <Option key={zone} value={zone} text={zone}>{zone}</Option>)}</Dropdown></TableCell><TableCell><Input aria-label={`${policy.subjectId} 配额原因`} value={draft.reason} onChange={(_, data) => update("reason", data.value)} /><Button aria-label={`保存 ${policy.subjectId} 配额`} appearance="subtle" disabled={busy || !mutationAuthorized} icon={<SaveRegular />} onClick={() => void savePolicy(policy)} /></TableCell></TableRow>; })}</TableBody></Table></div></section>

        <section className="admin-section visualization-advanced"><h2>高级管理员数据</h2>
          <form className="visualization-filter" onSubmit={(event) => { event.preventDefault(); void load(); }}>
            <AccountPicker label="搜索使用量用户" api={api} history selected={usageSubjectFilterAccount} disabled={busy}
              onSelect={setUsageSubjectFilterAccount} onClear={() => setUsageSubjectFilterAccount(undefined)} />
            <Button appearance="secondary" disabled={busy || loading} type="submit">刷新使用量</Button>
          </form>
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>用户</TableHeaderCell><TableHeaderCell>事件</TableHeaderCell><TableHeaderCell>单位变化</TableHeaderCell><TableHeaderCell>时间</TableHeaderCell><TableHeaderCell>Trace</TableHeaderCell></TableRow></TableHeader><TableBody>{usage.map((row) => <TableRow key={row.eventId}><TableCell><AccountLabel subject={row.subjectId} account={labels.accounts[row.subjectId]} /></TableCell><TableCell>{row.eventType}</TableCell><TableCell>{row.unitsDelta}</TableCell><TableCell>{date(row.createdAt)}</TableCell><TableCell>{row.traceId}</TableCell></TableRow>)}</TableBody></Table></div>
          <form className="visualization-filter" onSubmit={(event) => { event.preventDefault(); void load(); }}>
            <AccountPicker label="搜索审计用户" api={api} history selected={auditSubjectFilterAccount} disabled={busy}
              onSelect={setAuditSubjectFilterAccount} onClear={() => setAuditSubjectFilterAccount(undefined)} /><Field label="审计操作"><Input aria-label="审计操作" onChange={(_, data) => setAuditActionFilter(data.value)} value={auditActionFilter} /></Field><Field label="开始日期"><Input aria-label="开始日期" onChange={(_, data) => setAuditFromFilter(data.value)} type="date" value={auditFromFilter} /></Field><Field label="结束日期"><Input aria-label="结束日期" onChange={(_, data) => setAuditToFilter(data.value)} type="date" value={auditToFilter} /></Field>
            <Button appearance="secondary" disabled={busy || loading} type="submit">刷新审计</Button>
          </form>
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>操作</TableHeaderCell><TableHeaderCell>资源</TableHeaderCell><TableHeaderCell>原因</TableHeaderCell><TableHeaderCell>时间</TableHeaderCell><TableHeaderCell>Trace</TableHeaderCell></TableRow></TableHeader><TableBody>{audit.map((row) => <TableRow key={row.auditId}><TableCell>{row.action}</TableCell><TableCell>{row.resourceType}:{row.resourceId ?? "-"}</TableCell><TableCell>{row.reason ?? "-"}</TableCell><TableCell>{date(row.occurredAt)}</TableCell><TableCell>{row.traceId}</TableCell></TableRow>)}</TableBody></Table></div>
        </section>
      </> : null}
    </div>
  );
}
