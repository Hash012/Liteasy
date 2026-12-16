import { navigation, canOpenView, routeFromHash, type AdminView } from "./adminRoutes";
import { AccountLabel, useAccountLabels } from "./AccountLabel";
import { AdminActionDialog } from "./AdminActionDialog";
import { AdminPageStatus } from "./AdminPage";
import { AuditView } from "./AuditView";
import { ForumView, clearForumDraft } from "./ForumView";
import { OverviewView } from "./OverviewView";
import { AiErrorsView } from "./AiErrorsView";
import type { AiErrorFilters } from "./types";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Badge,
  Button,
  Dropdown,
  Option,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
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
import { ArrowSyncRegular, DeleteRegular, SaveRegular, ShieldLockRegular, SignOutRegular } from "@fluentui/react-icons";
import { AdminApiError, type AdminApiClient } from "./api";
import { VisualizationDashboardView } from "./VisualizationDashboardView";
import { ProviderConnectionsView } from "./ProviderConnectionsView";
import { AccountsView, clearAccountDraft, readAccountDraft } from "./AccountsView";
import { QuotasView } from "./QuotasView";
import { SupportAccessView } from "./SupportAccessView";
import { clearStorageQuotaDraft, formatBytes, readStorageQuotaDraft } from "./libraryAdmin";
import { InboxFeedbackView, InboxNoticesView } from "./InboxViews";
import type {
  AdminIdentity,
  AdminSession,
  GovernanceDirectory,
  ModelPolicy,
  OrganizationGovernance,
  RetrievalSource
} from "./types";

type Notice = { intent: "error" | "success" | "warning"; message: string; title: string };
type RetrievalConnectorType = Exclude<RetrievalSource["connectorType"], null>;
type Confirmation = {
  action: (reason: string) => Promise<void>;
  detail: string;
  requireReason?: boolean;
  title: string;
};

const retrievalConnectorEndpoints: Record<RetrievalConnectorType, string> = {
  crossref: "https://api.crossref.org/works",
  openalex: "https://api.openalex.org/works",
  semantic_scholar: "https://api.semanticscholar.org/graph/v1/paper/search"
};

function errorMessage(error: unknown) {
  if (error instanceof AdminApiError) {
    return `${error.message}${error.traceId ? ` (${error.traceId})` : ""}`;
  }
  return error instanceof Error ? error.message : "请求失败。";
}

function value(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section className="admin-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="admin-empty">{children}</div>;
}

// FormData remains the submission owner. The visible current label and named
// input are derived from one value; opening the list does not commit anything.
function AdminFormPicker({ name, label, defaultValue, disabled, options }: {
  name: string; label: string; defaultValue: string; disabled: boolean; options: { value: string; label: string }[];
}) {
  const [value, setValue] = useState(defaultValue);
  return <><Dropdown aria-label={label} disabled={disabled} selectedOptions={[value]}
    value={options.find((option) => option.value === value)?.label ?? value}
    onOptionSelect={(_, data) => { if (data.optionValue !== undefined) setValue(data.optionValue); }}>
    {options.map((option) => <Option key={option.value} value={option.value} text={option.label}>{option.label}</Option>)}
  </Dropdown><input type="hidden" name={name} value={value} disabled={disabled} /></>;
}

function ReasonField({ minimum = 8 }: { minimum?: number }) {
  return (
    <Field label="原因" required hint={`去除首尾空白并规范化后须有 ${minimum}–1,000 个字符。`}>
      <Input maxLength={1000} minLength={minimum} name="reason" required />
    </Field>
  );
}

export function AdminWorkspace({
  api,
  onLogout,
  onReauthenticate,
  session,
  availableViews
}: {
  api: AdminApiClient;
  onLogout: () => Promise<void>;
  onReauthenticate: () => Promise<void>;
  session: AdminSession;
  availableViews?: readonly [AdminView, ...AdminView[]];
}) {
  const [diagnosticFilters, setDiagnosticFilters] = useState<AiErrorFilters>({});
  const [auditVisited, setAuditVisited] = useState(window.location.hash === "#audit");
  const [forumTrace, setForumTrace] = useState("");
  const [forumSubject, setForumSubject] = useState<string>();
  const [quotaSubject, setQuotaSubject] = useState<string>();
  const [view, setView] = useState<AdminView>(() => {
    const route = routeFromHash(window.location.hash);
    if (availableViews) return route && availableViews.includes(route) ? route : availableViews[0];
    return route ?? (readAccountDraft(session.subjectId) ? "accounts" : readStorageQuotaDraft(session.subjectId) ? "quotas" : "overview");
  });
  const [forumVisited, setForumVisited] = useState(view === "forum");
  const positions = useRef<Partial<Record<AdminView, number>>>({});
  function open(target: AdminView, subject?: string) {
    if (availableViews && !availableViews.includes(target)) return;
    positions.current[view] = window.scrollY;
    if (target === "forum") setForumVisited(true);
    if (target === "audit") setAuditVisited(true);
    const hash = `#${target}${subject ? `/${encodeURIComponent(subject)}` : ""}`;
    if (window.location.hash !== hash) {
      window.history.pushState(null, "", hash);
      window.dispatchEvent(new Event("hashchange"));
    }
    setView(target);
  }
  function openAiErrors(filters: AiErrorFilters) {
    setDiagnosticFilters(filters);
    open("diagnostics");
  }
  useEffect(() => {
    const listener = (event: Event) => {
      const filters = (event as CustomEvent<AiErrorFilters>).detail;
      if (filters) openAiErrors(filters);
    };
    window.addEventListener("liteasy-admin-open-ai-errors", listener);
    return () => window.removeEventListener("liteasy-admin-open-ai-errors", listener);
  }, []);
  useEffect(() => {
    const sync = () => {
      const route = routeFromHash(window.location.hash);
      const page = availableViews && (!route || !availableViews.includes(route)) ? availableViews[0] : route ?? "overview";
      if (page === "forum") setForumVisited(true);
      if (page === "audit") setAuditVisited(true);
      setView(page);
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [availableViews]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (positions.current[view]) window.scrollTo(0, positions.current[view]!);
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);
  const [identity, setIdentity] = useState<AdminIdentity | null>(null);
  const [policy, setPolicy] = useState<ModelPolicy | null>(null);
  const [governance, setGovernance] = useState<GovernanceDirectory>({
    accountStatuses: [], organizations: [], roleGrants: [], supportGrants: []
  });
  const [sources, setSources] = useState<RetrievalSource[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState<unknown>();
  const [pageUpdated, setPageUpdated] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmationReason, setConfirmationReason] = useState("");
  const [sourceDraft, setSourceDraft] = useState<RetrievalSource | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const currentIdentity = await api.identity();
      setIdentity(currentIdentity);
      const { roles } = currentIdentity.principal;
      setView((current) => canOpenView(current, roles) ? current : "overview");
    } catch (error) {
      setIdentity(null);
      setView("overview");
      setNotice({ intent: "error", message: errorMessage(error), title: "管理数据加载失败" });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const allowed = identity !== null && canOpenView(view, identity.principal.roles);
  useEffect(() => {
    if (identity && !allowed) setView("overview");
  }, [identity, allowed]);

  useEffect(() => {
    setPageError(undefined);
    setPageUpdated(undefined);
    setPageLoading(false);
    if (!allowed || (view !== "models" && view !== "retrieval" && view !== "organizations")) return;
    let active = true;
    setPageLoading(true);
    const ignoreMissingPolicy = (error: unknown) => {
      if (error instanceof AdminApiError && error.code === "model_policy_not_configured") return null;
      throw error;
    };
    const request = view === "organizations"
      ? api.governance().then((result) => { if (active) setGovernance(result); })
      : view === "models"
        ? api.modelPolicy().catch(ignoreMissingPolicy).then((model) => { if (active) setPolicy(model); })
        : api.retrievalSources().then((result) => { if (active) setSources(result.sources); });
    void request.then(() => { if (active) setPageUpdated(Date.now()); })
      .catch((error) => { if (active) setPageError(error); })
      .finally(() => { if (active) setPageLoading(false); });
    return () => { active = false; };
  }, [api, allowed, refreshKey, view]);

  async function reloadPage() {
    setRefreshKey((value) => value + 1);
  }

  async function execute(title: string, task: () => Promise<unknown>, after?: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try {
      await task();
      if (after) await after();
      setNotice({ intent: "success", message: title, title: "操作完成" });
    } catch (error) {
      setNotice({ intent: "error", message: errorMessage(error), title: "操作失败" });
    } finally {
      setBusy(false);
    }
  }

  function confirm(
    title: string,
    detail: string,
    action: (reason: string) => Promise<void>,
    requireReason = false
  ) {
    setConfirmationReason("");
    setConfirmation({ action, detail, requireReason, title });
  }

  function setOrganizationStatus(organization: OrganizationGovernance) {
    const status = organization.status === "active" ? "suspended" : "active";
    confirm(
      status === "suspended" ? "确认暂停组织" : "确认恢复组织",
      `${organization.name} (${organization.organizationId})`,
      (reason) => execute("组织状态已更新。", () => api.setOrganizationStatus({
        expectedRevision: organization.revision,
        organizationId: organization.organizationId,
        reason,
        status
      }), reloadPage),
      true
    );
  }

  async function submitModelPolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await execute("模型策略已保存。", async () => {
      const result = await api.saveModelPolicy({
        cloudProxyEndpoint: value(data, "cloudProxyEndpoint"),
        defaultProvider: value(data, "defaultProvider"),
        expectedRevision: policy?.revision ?? 0,
        reason: value(data, "reason")
      });
      setPolicy(result.policy);
    }, reloadPage);
  }

  async function submitSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const connectorType = value(data, "connectorType") as RetrievalConnectorType;
    await execute("检索源已保存。", async () => {
      const result = await api.saveRetrievalSource({
        baseUrl: retrievalConnectorEndpoints[connectorType],
        connectorType,
        enabled: value(data, "enabled") === "true",
        expectedRevision: sourceDraft?.revision ?? 0,
        name: value(data, "name"),
        reason: value(data, "reason"),
        ...(sourceDraft ? { sourceId: sourceDraft.sourceId } : {}),
        sourceKind: value(data, "sourceKind") as "website" | "database"
      });
      setSources((current) => [
        ...current.filter((item) => item.sourceId !== result.source.sourceId),
        result.source
      ].sort((left, right) => left.name.localeCompare(right.name, "zh-CN")));
      setSourceDraft(null);
    }, reloadPage);
  }

  function removeSource(source: RetrievalSource) {
    confirm(
      "确认移除检索源",
      source.name,
      (reason) => execute("检索源已移除。", () => api.removeRetrievalSource({
        expectedRevision: source.revision,
        reason,
        sourceId: source.sourceId
      }), reloadPage),
      true
    );
  }

  const resolved = useAccountLabels(api, identity?.principal.roles.includes("platform_admin")
    ? [session.subjectId, ...(view === "organizations" ? governance.organizations.map((item) => item.ownerSubject) : [])] : []);
  const activeLabel = navigation.find((item) => item.id === view)?.label ?? "管理后台";

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-brand"><ShieldLockRegular /><strong>Liteasy 管理后台</strong></div>
        <div className="admin-topbar-actions">
          <span className="admin-subject"><AccountLabel subject={session.subjectId} account={resolved.accounts[session.subjectId]} /></span>
          {identity ? (
            <Badge appearance="tint" color={identity.authentication.fresh ? "success" : "warning"}>
              {identity.authentication.fresh ? "MFA 有效" : "需要重新认证"}
            </Badge>
          ) : null}
          <Tooltip content="刷新" relationship="label">
            <Button aria-label="刷新" icon={<ArrowSyncRegular />} onClick={() => { void reloadPage(); void refresh(); }} />
          </Tooltip>
          {!availableViews && <Tooltip content="退出" relationship="label">
            <Button aria-label="退出" icon={<SignOutRegular />} onClick={() => { clearAccountDraft(); clearStorageQuotaDraft(); clearForumDraft(); void onLogout(); }} />
          </Tooltip>}
        </div>
      </header>

      <aside className="admin-navigation" aria-label="管理功能">
        {([undefined, "账号与资源", "内容与运营", "运行与审计"] as const).map((group) => {
          const items = navigation.filter((item) => item.group === group && (!availableViews || availableViews.includes(item.id)) && canOpenView(item.id, identity?.principal.roles ?? []));
          return items.length ? <div className="admin-nav-group" key={group ?? "home"}>
            {group && <div className="admin-nav-label">{group}</div>}
            {items.map((item) => <Button appearance={view === item.id ? "primary" : "subtle"}
              aria-current={view === item.id ? "page" : undefined} icon={item.icon} key={item.id}
              onClick={() => {
                if (item.id === "diagnostics" && view !== "diagnostics") setDiagnosticFilters({});
                if (item.id === "audit") setForumTrace("");
                open(item.id);
              }}>{item.label}</Button>)}
          </div> : null;
        })}
      </aside>

      <main className="admin-content">
        <div className="admin-page-heading">
          <h1>{activeLabel}</h1>
          {identity && !identity.authentication.fresh ? (
            <Button appearance="primary" onClick={() => void onReauthenticate()}>重新认证</Button>
          ) : null}
        </div>

        {notice ? (
          <MessageBar intent={notice.intent}>
            <MessageBarBody><MessageBarTitle>{notice.title}</MessageBarTitle>{notice.message}</MessageBarBody>
          </MessageBar>
        ) : null}

        {loading ? <div className="admin-progress"><Spinner label="正在加载" /></div> : null}
        {(view === "models" || view === "retrieval" || view === "organizations") && <AdminPageStatus loading={pageLoading}
          error={pageError} updatedAt={pageUpdated} retry={() => void reloadPage()} />}
        {view === "overview" && identity && <OverviewView api={api} identity={identity} refreshKey={refreshKey} open={open} />}
        {allowed && view === "accounts" ? (
          <AccountsView api={api} actor={session.subjectId} onReauthenticate={onReauthenticate}
            onOpenAiErrors={(subjectId) => openAiErrors({ subjectId })}
            onOpenQuotas={(subject) => { setQuotaSubject(subject); open("quotas"); }}
            onOpenForum={(subject) => { setForumSubject(subject); open("forum"); }} />
        ) : null}
        {allowed && view === "organizations" ? (
          <OrganizationsView
            busy={busy}
            onStatusChange={setOrganizationStatus}
            organizations={governance.organizations}
            labels={resolved.accounts}
            onOpenAccount={(subject) => open("accounts", subject)}
          />
        ) : null}
        {allowed && view === "quotas" ? <QuotasView api={api} initialSubject={quotaSubject} onOpenAiErrors={() => openAiErrors({ mode: "cloud", phase: "admission" })} actor={session.subjectId} onReauthenticate={onReauthenticate} /> : null}
        {allowed && view === "notices" && canOpenView(view, identity?.principal.roles) ? <InboxNoticesView api={api} onReauthenticate={onReauthenticate} /> : null}
        {allowed && view === "feedback" && canOpenView(view, identity?.principal.roles) ? <InboxFeedbackView onOpenAccount={identity?.principal.roles.includes("platform_admin") ? (subject) => open("accounts", subject) : undefined} api={api} onReauthenticate={onReauthenticate} /> : null}
        {allowed && view === "support" ? <SupportAccessView onOpenAccount={(subject) => open("accounts", subject)} api={api} actor={session.subjectId} onReauthenticate={onReauthenticate} /> : null}
        {allowed && (view === "models" || view === "retrieval") ? <>
          <ProviderConnectionsView key={view} api={api} mode={view}
            writable={identity?.authentication.fresh === true} refreshKey={refreshKey} />
          <ModelsView
            view={view}
            busy={busy}
            onCancelSource={() => setSourceDraft(null)}
            onEditSource={setSourceDraft}
            onRemoveSource={removeSource}
            onSavePolicy={submitModelPolicy}
            onSaveSource={submitSource}
            policy={policy}
            sourceDraft={sourceDraft}
            sources={sources}
          />
        </> : null}
        {allowed && view === "diagnostics" && canOpenView(view, identity?.principal.roles) && <AiErrorsView onOpenAccount={(subject) => open("accounts", subject)} api={api} initial={diagnosticFilters} />}
        {allowed && view === "visualization" ? (
          <VisualizationDashboardView
            api={api}
            onOpenAiErrors={(!availableViews || availableViews.includes("diagnostics")) && canOpenView("diagnostics", identity?.principal.roles) ? () => openAiErrors({ feature: "visualization" }) : undefined}
            onOpenProviders={() => open("models")}
            principal={identity ? { ...identity.principal, authenticationFresh: identity.authentication.fresh } : null}
          />
        ) : null}
        {auditVisited && identity && canOpenView("audit", identity.principal.roles) && <AuditView visible={view === "audit"} api={api} key={`${forumTrace}:${refreshKey}`} forumTrace={forumTrace}
          onOpenAccount={(subject) => open("accounts", subject)} />}
        {forumVisited && identity && canOpenView("forum", identity.principal.roles) && <ForumView
          key={forumSubject ?? "all"} filterSubject={forumSubject} api={api} actor={session.subjectId} visible={view === "forum"} refreshKey={refreshKey}
          onOpenAccount={(subject) => open("accounts", subject)} onReauthenticate={onReauthenticate}
          onOpenAudit={(trace) => { setForumTrace(trace); open("audit"); }} />}
      </main>

      {confirmation && <AdminActionDialog title={confirmation.title} detail={confirmation.detail} busy={busy}
        range={confirmation.requireReason ? { min: 8, max: 1000, normalize: true } : undefined}
        reason={confirmationReason} onReason={setConfirmationReason} onClose={() => setConfirmation(null)}
        onConfirm={(reason) => { setConfirmation(null); void confirmation.action(reason); }} />}
    </div>
  );
}

function OrganizationsView({ busy, onStatusChange, organizations, labels, onOpenAccount }: {
  busy: boolean;
  onStatusChange: (organization: OrganizationGovernance) => void;
  organizations: OrganizationGovernance[];
  labels: Record<string, import("./types").AccountIdentity>;
  onOpenAccount: (subject: string) => void;
}) {
  return (
    <div className="admin-view">
      <Section title="组织">
        {organizations.length ? (
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>组织</TableHeaderCell><TableHeaderCell>负责人</TableHeaderCell><TableHeaderCell>成员</TableHeaderCell><TableHeaderCell>存储</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHeader><TableBody>
            {organizations.map((organization) => <TableRow key={organization.organizationId}>
              <TableCell>{organization.name}<br /><small>{organization.organizationId}</small></TableCell>
              <TableCell><AccountLabel subject={organization.ownerSubject} account={labels[organization.ownerSubject]} onOpen={onOpenAccount} /></TableCell>
              <TableCell>{organization.memberCount}</TableCell>
              <TableCell>{formatBytes(organization.usedBytes)} / {formatBytes(organization.limitBytes)}</TableCell>
              <TableCell><Badge color={organization.status === "active" ? "success" : organization.status === "suspended" ? "warning" : "danger"}>{organization.status}</Badge></TableCell>
              <TableCell>{organization.status !== "deleted" ? <Button appearance="secondary" disabled={busy} onClick={() => onStatusChange(organization)}>{organization.status === "active" ? "暂停" : "恢复"}</Button> : null}</TableCell>
            </TableRow>)}
          </TableBody></Table></div>
        ) : <Empty>没有组织</Empty>}
      </Section>
    </div>
  );
}

function ModelsView({
  view,
  busy,
  onCancelSource,
  onEditSource,
  onRemoveSource,
  onSavePolicy,
  onSaveSource,
  policy,
  sourceDraft,
  sources
}: {
  view: "models" | "retrieval";
  busy: boolean;
  onCancelSource: () => void;
  onEditSource: (source: RetrievalSource) => void;
  onRemoveSource: (source: RetrievalSource) => void;
  onSavePolicy: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onSaveSource: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  policy: ModelPolicy | null;
  sourceDraft: RetrievalSource | null;
  sources: RetrievalSource[];
}) {
  return (
    <div className="admin-view">
      {view === "models" && <Section title="Liteasy 云代理地址">
        <form className="admin-form admin-form-horizontal admin-form-inline-actions" key={policy?.revision ?? 0} onSubmit={onSavePolicy}>
          <Field label="桌面端连接地址" hint="使用 Liteasy 账号服务的 HTTPS 地址。" required>
            <Input defaultValue={policy?.cloudProxyEndpoint ?? ""} name="cloudProxyEndpoint" required type="url" />
          </Field>
          <input type="hidden" name="defaultProvider" value="openai" />
          <ReasonField />
          <Button appearance="primary" disabled={busy} icon={<SaveRegular />} type="submit">保存策略</Button>
        </form>
      </Section>}
      {view === "retrieval" && <><Section title={sourceDraft ? "编辑检索源" : "新增检索源"}>
        <form className="admin-form admin-form-horizontal admin-form-inline-actions" key={sourceDraft?.sourceId ?? "new"} onSubmit={onSaveSource}>
          <Field label="名称" required><Input defaultValue={sourceDraft?.name ?? ""} maxLength={120} name="name" required /></Field>
          <Field label="类型" required><AdminFormPicker defaultValue={sourceDraft?.sourceKind ?? "database"} name="sourceKind" label="类型" disabled={busy} options={[{ value: "website", label: "网站" }, { value: "database", label: "数据库" }]} /></Field>
          <Field label="连接器" required><AdminFormPicker defaultValue={sourceDraft?.connectorType ?? "crossref"} name="connectorType" label="连接器" disabled={busy} options={[{ value: "crossref", label: "Crossref" }, { value: "openalex", label: "OpenAlex" }, { value: "semantic_scholar", label: "Semantic Scholar" }]} /></Field>
          <Field label="状态"><AdminFormPicker defaultValue={String(sourceDraft?.enabled ?? true)} name="enabled" label="状态" disabled={busy} options={[{ value: "true", label: "启用" }, { value: "false", label: "停用" }]} /></Field>
          <ReasonField />
          <div className="admin-form-actions">
            <Button appearance="primary" disabled={busy} icon={<SaveRegular />} type="submit">保存</Button>
            {sourceDraft ? <Button appearance="secondary" onClick={onCancelSource} type="button">取消编辑</Button> : null}
          </div>
        </form>
      </Section>
      <Section title="检索源">
        {sources.length ? (
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>名称</TableHeaderCell><TableHeaderCell>连接器</TableHeaderCell><TableHeaderCell>类型</TableHeaderCell><TableHeaderCell>地址</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHeader><TableBody>
            {sources.map((source) => (
              <TableRow key={source.sourceId}>
                <TableCell>{source.name}</TableCell><TableCell>{source.connectorType ?? "待重新配置"}</TableCell><TableCell>{source.sourceKind}</TableCell><TableCell>{source.baseUrl}</TableCell>
                <TableCell><Badge color={source.enabled ? "success" : "subtle"}>{source.enabled ? "启用" : "停用"}</Badge></TableCell>
                <TableCell><div className="admin-row-actions"><Button appearance="subtle" onClick={() => onEditSource(source)}>编辑</Button><Button appearance="subtle" icon={<DeleteRegular />} onClick={() => onRemoveSource(source)}>移除</Button></div></TableCell>
              </TableRow>
            ))}
          </TableBody></Table></div>
        ) : <Empty>没有检索源</Empty>}
      </Section></>}
    </div>
  );
}
