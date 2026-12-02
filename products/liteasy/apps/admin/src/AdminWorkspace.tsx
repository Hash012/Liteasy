import { AiErrorsView } from "./AiErrorsView";
import type { AiErrorFilters } from "./types";
import { useCallback, useEffect, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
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
  Textarea,
  Tooltip
} from "@fluentui/react-components";
import {
  ArrowSyncRegular,
  BrainCircuitRegular,
  ClipboardTaskListLtrRegular,
  CommentMultipleRegular,
  DatabaseRegular,
  DataUsageSettingsRegular,
  DeleteRegular,
  PulseRegular,
  GaugeRegular,
  KeyRegular,
  MailRegular,
  PeopleTeamRegular,
  SaveRegular,
  ShieldLockRegular,
  SignOutRegular
} from "@fluentui/react-icons";
import { AdminApiError, type AdminApiClient } from "./api";
import { VisualizationDashboardView } from "./VisualizationDashboardView";
import { accountSubjectFromHash, AccountsView, clearAccountDraft, readAccountDraft } from "./AccountsView";
import { QuotasView } from "./QuotasView";
import { SupportAccessView } from "./SupportAccessView";
import { clearStorageQuotaDraft, formatBytes, readStorageQuotaDraft } from "./libraryAdmin";
import { InboxFeedbackView, InboxNoticesView } from "./InboxViews";
import type {
  AdminIdentity,
  AdminSession,
  AuditEvent,
  ForumAnnotation,
  ForumTagAppeal,
  GovernanceDirectory,
  ModelPolicy,
  OrganizationGovernance,
  RetrievalSource
} from "./types";

type AdminView = "diagnostics" | "accounts" | "audit" | "feedback" | "forum" | "models" | "notices" | "organizations" | "overview" | "quotas" | "support" | "visualization";
type Notice = { intent: "error" | "success" | "warning"; message: string; title: string };
type RetrievalConnectorType = Exclude<RetrievalSource["connectorType"], null>;
type Confirmation = {
  action: (reason: string) => Promise<void>;
  detail: string;
  requireReason?: boolean;
  title: string;
};

const navigation: Array<{ icon: ReactElement; id: AdminView; label: string }> = [
  { icon: <ShieldLockRegular />, id: "overview", label: "概览" },
  { icon: <PeopleTeamRegular />, id: "accounts", label: "账号与角色" },
  { icon: <DatabaseRegular />, id: "organizations", label: "组织治理" },
  { icon: <GaugeRegular />, id: "quotas", label: "配额" },
  { icon: <KeyRegular />, id: "support", label: "PDF 支持授权" },
  { icon: <MailRegular />, id: "notices", label: "通知管理" },
  { icon: <CommentMultipleRegular />, id: "feedback", label: "反馈处理" },
  { icon: <BrainCircuitRegular />, id: "models", label: "模型与检索" },
  { icon: <DataUsageSettingsRegular />, id: "visualization", label: "可视化治理" },
  { icon: <PulseRegular />, id: "diagnostics", label: "运行诊断" },
  { icon: <ClipboardTaskListLtrRegular />, id: "audit", label: "审计" },
  { icon: <CommentMultipleRegular />, id: "forum", label: "论坛治理" }
];

function canOpenView(view: AdminView, roles: readonly string[] = []) {
  if (view === "overview" || roles.includes("platform_admin")) return true;
  if (view === "diagnostics" || view === "accounts" || view === "support" || view === "quotas") return false;
  if (view === "notices") return roles.includes("notification_publisher");
  if (view === "feedback") return roles.includes("feedback_operator");
  return roles.includes("developer_diagnostics");
}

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

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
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
    <Field label="原因" required>
      <Textarea maxLength={1000} minLength={minimum} name="reason" required resize="vertical" />
    </Field>
  );
}

export function AdminWorkspace({
  api,
  onLogout,
  onReauthenticate,
  session
}: {
  api: AdminApiClient;
  onLogout: () => Promise<void>;
  onReauthenticate: () => Promise<void>;
  session: AdminSession;
}) {
  const [diagnosticFilters, setDiagnosticFilters] = useState<AiErrorFilters>({});
  function openAiErrors(filters: AiErrorFilters) {
    setDiagnosticFilters(filters);
    setView("diagnostics");
  }
  const [view, setView] = useState<AdminView>(() => accountSubjectFromHash() || readAccountDraft(session.subjectId) ? "accounts"
    : readStorageQuotaDraft(session.subjectId) ? "quotas" : "overview");
  const [identity, setIdentity] = useState<AdminIdentity | null>(null);
  const [policy, setPolicy] = useState<ModelPolicy | null>(null);
  const [governance, setGovernance] = useState<GovernanceDirectory>({
    accountStatuses: [], organizations: [], roleGrants: [], supportGrants: []
  });
  const [sources, setSources] = useState<RetrievalSource[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [nextAuditBefore, setNextAuditBefore] = useState<string | null>(null);
  const [forumAnnotations, setForumAnnotations] = useState<ForumAnnotation[]>([]);
  const [forumTagAppeals, setForumTagAppeals] = useState<ForumTagAppeal[]>([]);
  const [forumError, setForumError] = useState("");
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
      if (!roles.includes("platform_admin") && !roles.includes("developer_diagnostics")) return;
      const [governanceResult, modelResult, sourceResult, auditResult, forumResult, appealResult] = await Promise.allSettled([
        api.governance(),
        api.modelPolicy(),
        api.retrievalSources(),
        api.audit({ limit: 50 }),
        api.forumAnnotations(),
        api.forumTagAppeals()
      ]);
      if (governanceResult.status === "fulfilled") setGovernance(governanceResult.value);
      else setNotice({ intent: "warning", message: errorMessage(governanceResult.reason), title: "治理目录加载失败" });
      if (modelResult.status === "fulfilled") setPolicy(modelResult.value);
      else if (!(modelResult.reason instanceof AdminApiError && modelResult.reason.code === "model_policy_not_configured")) {
        setNotice({ intent: "warning", message: errorMessage(modelResult.reason), title: "模型策略加载失败" });
      }
      if (sourceResult.status === "fulfilled") setSources(sourceResult.value.sources);
      if (auditResult.status === "fulfilled") {
        setAuditEvents(auditResult.value.events);
        setNextAuditBefore(auditResult.value.nextBefore);
      }
      if (forumResult.status === "fulfilled") {
        setForumAnnotations(forumResult.value.annotations);
        setForumError("");
      } else {
        setForumAnnotations([]);
        setForumError(errorMessage(forumResult.reason));
      }
      if (appealResult.status === "fulfilled") setForumTagAppeals(appealResult.value.appeals);
      else {
        setForumTagAppeals([]);
        setForumError((current) => current || errorMessage(appealResult.reason));
      }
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
      }), refresh),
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
    }, refresh);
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
    }, refresh);
  }

  function removeSource(source: RetrievalSource) {
    confirm(
      "确认移除检索源",
      source.name,
      (reason) => execute("检索源已移除。", () => api.removeRetrievalSource({
        expectedRevision: source.revision,
        reason,
        sourceId: source.sourceId
      }), refresh),
      true
    );
  }

  async function filterAudit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await execute("审计记录已刷新。", async () => {
      const result = await api.audit({
        ...(value(data, "action") ? { action: value(data, "action") } : {}),
        limit: 50
      });
      setAuditEvents(result.events);
      setNextAuditBefore(result.nextBefore);
    });
  }

  async function loadMoreAudit() {
    if (!nextAuditBefore) return;
    await execute("已加载更多审计记录。", async () => {
      const result = await api.audit({ before: nextAuditBefore, limit: 50 });
      setAuditEvents((current) => [...current, ...result.events]);
      setNextAuditBefore(result.nextBefore);
    });
  }

  function moderateAnnotation(annotation: ForumAnnotation) {
    const withdrawn = Boolean(annotation.withdrawnAt);
    const action = withdrawn ? "restore" : "withdraw";
    confirm(
      withdrawn ? "确认恢复批注" : "确认撤回批注",
      annotation.body.slice(0, 80) || annotation.id,
      (reason) => execute("批注状态已更新。", () => api.moderateForumAnnotation({
        action,
        annotationId: annotation.id,
        reason
      }), refresh),
      true
    );
  }

  function resolveTagAppeal(appeal: ForumTagAppeal, decision: "accepted" | "rejected") {
    if (appeal.detailsAvailable === false) return;
    confirm(
      decision === "accepted" ? "确认移除平台标签" : "确认维持平台标签",
      `#${appeal.tag} · ${appeal.annotationBody.slice(0, 80)}`,
      (reason) => execute("标签申诉已审核。", () => api.resolveForumTagAppeal({
        appealId: appeal.appealId,
        decision,
        reason
      }), refresh),
      true
    );
  }

  const activeLabel = navigation.find((item) => item.id === view)?.label ?? "管理后台";

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-brand"><ShieldLockRegular /><strong>Liteasy 管理后台</strong></div>
        <div className="admin-topbar-actions">
          <span className="admin-subject">{identity?.principal.subjectId ?? session.subjectId}</span>
          {identity ? (
            <Badge appearance="tint" color={identity.authentication.fresh ? "success" : "warning"}>
              {identity.authentication.fresh ? "MFA 有效" : "需要重新认证"}
            </Badge>
          ) : null}
          <Tooltip content="刷新" relationship="label">
            <Button aria-label="刷新" icon={<ArrowSyncRegular />} onClick={() => void refresh()} />
          </Tooltip>
          <Tooltip content="退出" relationship="label">
            <Button aria-label="退出" icon={<SignOutRegular />} onClick={() => { clearAccountDraft(); clearStorageQuotaDraft(); void onLogout(); }} />
          </Tooltip>
        </div>
      </header>

      <aside className="admin-navigation" aria-label="管理功能">
        {navigation.filter((item) => canOpenView(item.id, identity?.principal.roles)).map((item) => (
          <Button
            appearance={view === item.id ? "primary" : "subtle"}
            aria-current={view === item.id ? "page" : undefined}
            icon={item.icon}
            key={item.id}
            onClick={() => {
              if (item.id !== "accounts" && window.location.hash.startsWith("#accounts")) {
                window.history.replaceState(null, "", window.location.pathname + window.location.search);
                clearAccountDraft();
              }
              if (item.id === "diagnostics" && view !== "diagnostics") setDiagnosticFilters({});
              setView(item.id);
            }}
          >
            {item.label}
          </Button>
        ))}
      </aside>

      <main className="admin-content">
        <div className="admin-page-heading">
          <div><h1>{activeLabel}</h1><span>更新于 {formatDate(new Date().toISOString())}</span></div>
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
        {!loading && view === "overview" ? (
          <Overview
            forumError={forumError}
            governance={governance}
            identity={identity}
            policy={policy}
            sources={sources}
          />
        ) : null}
        {!loading && view === "accounts" ? (
          <AccountsView api={api} actor={session.subjectId} onReauthenticate={onReauthenticate} />
        ) : null}
        {!loading && view === "organizations" ? (
          <OrganizationsView
            busy={busy}
            onStatusChange={setOrganizationStatus}
            organizations={governance.organizations}
          />
        ) : null}
        {!loading && view === "quotas" ? <QuotasView api={api} onOpenAiErrors={() => openAiErrors({ mode: "cloud", phase: "admission" })} actor={session.subjectId} onReauthenticate={onReauthenticate} /> : null}
        {!loading && view === "notices" && canOpenView(view, identity?.principal.roles) ? <InboxNoticesView api={api} onReauthenticate={onReauthenticate} /> : null}
        {!loading && view === "feedback" && canOpenView(view, identity?.principal.roles) ? <InboxFeedbackView api={api} onReauthenticate={onReauthenticate} /> : null}
        {!loading && view === "support" ? <SupportAccessView api={api} actor={session.subjectId} onReauthenticate={onReauthenticate} /> : null}
        {!loading && view === "models" ? (
          <ModelsView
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
        ) : null}
        {!loading && view === "diagnostics" && canOpenView(view, identity?.principal.roles) && <AiErrorsView api={api} initial={diagnosticFilters} />}
        {!loading && view === "visualization" ? (
          <VisualizationDashboardView
            api={api}
            onOpenAiErrors={canOpenView("diagnostics", identity?.principal.roles) ? () => openAiErrors({ feature: "visualization" }) : undefined}
            principal={identity ? { ...identity.principal, authenticationFresh: identity.authentication.fresh } : null}
          />
        ) : null}
        {!loading && view === "audit" ? (
          <AuditView
            busy={busy}
            events={auditEvents}
            hasMore={Boolean(nextAuditBefore)}
            onFilter={filterAudit}
            onLoadMore={loadMoreAudit}
          />
        ) : null}
        {!loading && view === "forum" ? (
          <ForumView
            annotations={forumAnnotations}
            appeals={forumTagAppeals}
            busy={busy}
            error={forumError}
            onModerate={moderateAnnotation}
            onResolveAppeal={resolveTagAppeal}
          />
        ) : null}
      </main>

      {confirmation ? (
        <Dialog open onOpenChange={(_, data) => !data.open && setConfirmation(null)}>
          <DialogSurface>
            <DialogBody>
              <DialogTitle>{confirmation.title}</DialogTitle>
              <DialogContent>
                <p className="admin-confirm-detail">{confirmation.detail}</p>
                {confirmation.requireReason ? (
                  <Field label="原因" required>
                    <Textarea
                      autoFocus
                      minLength={8}
                      onChange={(_, data) => setConfirmationReason(data.value)}
                      required
                      value={confirmationReason}
                    />
                  </Field>
                ) : null}
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setConfirmation(null)}>取消</Button>
                <Button
                  appearance="primary"
                  disabled={busy || Boolean(confirmation.requireReason && confirmationReason.trim().length < 8)}
                  onClick={() => {
                    const action = confirmation.action;
                    setConfirmation(null);
                    void action(confirmationReason.trim());
                  }}
                >
                  确认
                </Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      ) : null}
    </div>
  );
}

function Overview({
  forumError,
  governance,
  identity,
  policy,
  sources
}: {
  forumError: string;
  governance: GovernanceDirectory;
  identity: AdminIdentity | null;
  policy: ModelPolicy | null;
  sources: RetrievalSource[];
}) {
  return (
    <div className="admin-view">
      <div className="admin-metrics">
        <div className="admin-metric"><span>组织</span><strong>{governance.organizations.filter((item) => item.status !== "deleted").length}</strong></div>
        <div className="admin-metric"><span>活动平台角色</span><strong>{governance.roleGrants.filter((item) => item.state === "active").length}</strong></div>
        <div className="admin-metric"><span>启用检索源</span><strong>{sources.filter((item) => item.enabled).length}</strong></div>
        <div className="admin-metric"><span>活动支持授权</span><strong>{governance.supportGrants.filter((item) => !item.revokedAt && Date.parse(item.expiresAt) > Date.now()).length}</strong></div>
      </div>
      <Section title="当前身份">
        <dl className="admin-details">
          <div><dt>Subject</dt><dd>{identity?.principal.subjectId ?? "-"}</dd></div>
          <div><dt>角色</dt><dd>{identity?.principal.roles.join(", ") || "-"}</dd></div>
          <div><dt>认证方法</dt><dd>{identity?.authentication.methods.join(", ") || "-"}</dd></div>
          <div><dt>新鲜认证</dt><dd>{identity?.authentication.fresh ? "是" : "否"}</dd></div>
        </dl>
      </Section>
      <Section title="模型策略">
        {policy ? (
          <dl className="admin-details">
            <div><dt>默认 Provider</dt><dd>{policy.defaultProvider}</dd></div>
            <div><dt>代理端点</dt><dd>{policy.cloudProxyEndpoint}</dd></div>
            <div><dt>修订号</dt><dd>{policy.revision}</dd></div>
            <div><dt>更新者</dt><dd>{policy.updatedBy}</dd></div>
          </dl>
        ) : <Empty>未配置模型策略</Empty>}
      </Section>
      {forumError ? (
        <MessageBar intent="warning"><MessageBarBody><MessageBarTitle>论坛治理不可用</MessageBarTitle>{forumError}</MessageBarBody></MessageBar>
      ) : null}
    </div>
  );
}

function OrganizationsView({ busy, onStatusChange, organizations }: {
  busy: boolean;
  onStatusChange: (organization: OrganizationGovernance) => void;
  organizations: OrganizationGovernance[];
}) {
  return (
    <div className="admin-view">
      <Section title="组织">
        {organizations.length ? (
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>组织</TableHeaderCell><TableHeaderCell>负责人</TableHeaderCell><TableHeaderCell>成员</TableHeaderCell><TableHeaderCell>存储</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHeader><TableBody>
            {organizations.map((organization) => <TableRow key={organization.organizationId}>
              <TableCell>{organization.name}<br /><small>{organization.organizationId}</small></TableCell>
              <TableCell>{organization.ownerSubject}</TableCell>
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
      <Section title="模型代理策略">
        <form className="admin-form admin-form-horizontal" key={policy?.revision ?? 0} onSubmit={onSavePolicy}>
          <Field label="代理端点" required><Input defaultValue={policy?.cloudProxyEndpoint ?? ""} name="cloudProxyEndpoint" required type="url" /></Field>
          <Field label="云端服务商"><Input name="defaultProvider" value="openai" readOnly /></Field>
          <ReasonField />
          <Button appearance="primary" disabled={busy} icon={<SaveRegular />} type="submit">保存策略</Button>
        </form>
      </Section>
      <Section title={sourceDraft ? "编辑检索源" : "新增检索源"}>
        <form className="admin-form admin-form-horizontal" key={sourceDraft?.sourceId ?? "new"} onSubmit={onSaveSource}>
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
      </Section>
    </div>
  );
}

function AuditView({ busy, events, hasMore, onFilter, onLoadMore }: {
  busy: boolean;
  events: AuditEvent[];
  hasMore: boolean;
  onFilter: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onLoadMore: () => Promise<void>;
}) {
  return (
    <div className="admin-view">
      <form className="admin-filter" onSubmit={onFilter}>
        <Field label="动作"><Input name="action" /></Field>
        <Button appearance="primary" disabled={busy} type="submit">筛选</Button>
      </form>
      <Section title="审计事件">
        {events.length ? (
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>时间</TableHeaderCell><TableHeaderCell>操作者</TableHeaderCell><TableHeaderCell>动作</TableHeaderCell><TableHeaderCell>资源</TableHeaderCell><TableHeaderCell>原因</TableHeaderCell><TableHeaderCell>Trace ID</TableHeaderCell></TableRow></TableHeader><TableBody>
            {events.map((event) => <TableRow key={event.auditId}><TableCell>{formatDate(event.occurredAt)}</TableCell><TableCell>{event.actorId}</TableCell><TableCell>{event.action}</TableCell><TableCell>{event.resourceType}{event.resourceId ? `:${event.resourceId}` : ""}</TableCell><TableCell>{event.reason ?? "-"}</TableCell><TableCell>{event.traceId}</TableCell></TableRow>)}
          </TableBody></Table></div>
        ) : <Empty>没有审计事件</Empty>}
        {hasMore ? <Button appearance="secondary" disabled={busy} onClick={() => void onLoadMore()}>加载更多</Button> : null}
      </Section>
    </div>
  );
}

function ForumView({ annotations, appeals, busy, error, onModerate, onResolveAppeal }: {
  annotations: ForumAnnotation[];
  appeals: ForumTagAppeal[];
  busy: boolean;
  error: string;
  onModerate: (annotation: ForumAnnotation) => void;
  onResolveAppeal: (appeal: ForumTagAppeal, decision: "accepted" | "rejected") => void;
}) {
  if (error) return <MessageBar intent="error"><MessageBarBody><MessageBarTitle>论坛治理不可用</MessageBarTitle>{error}</MessageBarBody></MessageBar>;
  return (
    <div className="admin-view">
      <Section title="平台标签申诉">
        {appeals.length ? (
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>标签</TableHeaderCell><TableHeaderCell>批注</TableHeaderCell><TableHeaderCell>申诉人</TableHeaderCell><TableHeaderCell>理由</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHeader><TableBody>
            {appeals.map((appeal) => <TableRow key={appeal.appealId}><TableCell>#{appeal.tag}</TableCell><TableCell>{appeal.detailsAvailable === false ? "提交时受众未知，等待作者重新提交材料" : appeal.annotationBody.slice(0, 100)}</TableCell><TableCell>{appeal.authorName}<br /><small>{appeal.submittedBy}</small></TableCell><TableCell>{appeal.reason}</TableCell><TableCell><div className="admin-row-actions"><Button appearance="primary" disabled={busy || appeal.detailsAvailable === false} onClick={() => onResolveAppeal(appeal, "accepted")}>移除标签</Button><Button appearance="secondary" disabled={busy || appeal.detailsAvailable === false} onClick={() => onResolveAppeal(appeal, "rejected")}>维持标签</Button></div></TableCell></TableRow>)}
          </TableBody></Table></div>
        ) : <Empty>没有待审核的标签申诉</Empty>}
      </Section>
      <Section title="批注">
        {annotations.length ? (
          <div className="admin-table-wrap"><Table size="small"><TableHeader><TableRow><TableHeaderCell>批注</TableHeaderCell><TableHeaderCell>作者</TableHeaderCell><TableHeaderCell>可见范围</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHeader><TableBody>
            {annotations.map((annotation) => {
              const withdrawn = Boolean(annotation.withdrawnAt);
              return <TableRow key={annotation.id}><TableCell>{annotation.body.slice(0, 100)}</TableCell><TableCell>{annotation.authorName || annotation.authorId}</TableCell><TableCell>{annotation.visibility}</TableCell><TableCell><Badge color={withdrawn ? "danger" : "success"}>{withdrawn ? "已撤回" : "有效"}</Badge></TableCell><TableCell><Button appearance="secondary" disabled={busy} onClick={() => onModerate(annotation)}>{withdrawn ? "恢复" : "撤回"}</Button></TableCell></TableRow>;
            })}
          </TableBody></Table></div>
        ) : <Empty>没有批注</Empty>}
      </Section>
    </div>
  );
}
