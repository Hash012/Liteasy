import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AdminWorkspace } from "../AdminWorkspace";
import { AdminApiError, type AdminApiClient } from "../api";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
});

test("loads identity, policy, retrieval, audit, and forum data into task views", async () => {
  const api = {
    audit: vi.fn(async () => ({ events: [{
      action: "model_policy_updated",
      actorAudience: "liteasy-admin",
      actorId: "admin-1",
      auditId: "audit-1",
      detail: {},
      occurredAt: "2026-08-07T00:00:00.000Z",
      reason: "Approved update",
      resourceId: "active",
      resourceType: "model_policy",
      scopeId: null,
      scopeType: null,
      traceId: "trace-1"
    }], nextBefore: null })),
    forumAnnotations: vi.fn(async () => ({ annotations: [] })),
    forumTagAppeals: vi.fn(async () => ({ appeals: [] })),
    governance: vi.fn(async () => ({
      accountStatuses: [],
      organizations: [{
        createdAt: "2026-08-07T00:00:00.000Z",
        limitBytes: 2097152,
        memberCount: 3,
        name: "Research Team",
        organizationId: "organization-1",
        ownerSubject: "owner-1",
        revision: 1,
        status: "active",
        updatedAt: "2026-08-07T00:00:00.000Z",
        usedBytes: 1048576
      }],
      roleGrants: [],
      supportGrants: []
    })),
    identity: vi.fn(async () => ({
      authentication: { fresh: true, methods: ["pwd", "mfa"] },
      principal: { grants: [], roles: ["platform_admin"], subjectId: "admin-1" }
    })),
    providerConfiguration: vi.fn(async () => ({ available: false, connections: [], chatModels: [], retrieval: { configured: false, revision: 0 } })),
    listVisualizationProviderRoutes: vi.fn(async () => ({ routes: [] })),
    modelPolicy: vi.fn(async () => ({
      cloudProxyEndpoint: "https://models.liteasy.example",
      defaultProvider: "openai",
      policyVersion: "policy-1",
      revision: 1,
      syncedAt: "2026-08-07T00:00:00.000Z",
      updatedBy: "admin-1"
    })),
    retrievalSources: vi.fn(async () => ({ sources: [{
      baseUrl: "https://search.example",
      connectorType: "crossref",
      enabled: true,
      name: "Public Search",
      revision: 1,
      sourceId: "source-1",
      sourceKind: "website",
      updatedAt: "2026-08-07T00:00:00.000Z",
      updatedBy: "admin-1"
    }] }))
  } as unknown as AdminApiClient;

  render(<AdminWorkspace
    api={api}
    onLogout={async () => undefined}
    onReauthenticate={async () => undefined}
    session={{ accessToken: "token", expiresAt: "2026-08-07T01:00:00.000Z", mode: "oauth", subjectId: "admin-1" }}
  />);

  await waitFor(() => expect(api.identity).toHaveBeenCalled());
  expect(await screen.findByText("MFA 有效")).toBeInTheDocument();
  expect(api.governance).not.toHaveBeenCalled();
  expect(api.audit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "组织治理" }));
  expect(await screen.findByText("Research Team")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "AI 服务商与模型" }));
  expect(await screen.findByDisplayValue("https://models.liteasy.example")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "文献检索" }));
  expect(await screen.findByText("Public Search")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "审计" }));
  expect(await screen.findByText("model_policy_updated")).toBeInTheDocument();
  expect(screen.getByText("trace-1")).toBeInTheDocument();
});

test("explains each audit source and jumps directly to a requested page", async () => {
  const audit = vi.fn(async ({ page }) => ({ events: [], page, totalPages: 7 }));
  const forumPage = vi.fn(async (_kind, { page }) => ({ items: [], page, totalPages: 2 }));
  const api = {
    audit, forumPage,
    identity: async () => ({ authentication: { fresh: true, methods: ["mfa"] }, principal: { grants: [], roles: ["platform_admin"], subjectId: "admin" } })
  } as unknown as AdminApiClient;
  window.history.replaceState(null, "", "#audit");
  render(<AdminWorkspace api={api} onLogout={vi.fn()} onReauthenticate={vi.fn()}
    session={{ accessToken: "token", expiresAt: "2026-08-07T01:00:00.000Z", mode: "oauth", subjectId: "admin" }} />);
  expect(await screen.findByText("第 1 页 / 共 7 页")).toBeVisible();
  fireEvent.click(screen.getByText(/^审计动作代码说明/));
  expect(screen.getByText("platform_role_granted")).toBeVisible();
  fireEvent.change(screen.getByRole("spinbutton", { name: "跳转页码" }), { target: { value: "6" } });
  fireEvent.click(screen.getByRole("button", { name: "跳转" }));
  expect(await screen.findByText("第 6 页 / 共 7 页")).toBeVisible();
  expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ page: 6, limit: 50 }), expect.any(AbortSignal));
  fireEvent.click(screen.getByRole("tab", { name: "论坛" }));
  expect(await screen.findByText("第 1 页 / 共 2 页")).toBeVisible();
  expect(screen.getByText("delete", { selector: "code" })).toBeVisible();
  expect(forumPage).toHaveBeenLastCalledWith("audit", expect.objectContaining({ page: 1 }), expect.any(AbortSignal));
});

test("historical appeals with unknown submission audience show status without enabling review", async () => {
  const api = {
    identity: async () => ({ authentication: { fresh: true, methods: ["mfa"] }, principal: { grants: [], roles: ["platform_admin"], subjectId: "admin" } }),
    modelPolicy: async () => null,
    retrievalSources: async () => ({ sources: [] }),
    governance: async () => ({ accountStatuses: [], organizations: [], roleGrants: [], supportGrants: [] }),
    audit: async () => ({ events: [], nextBefore: null }),
    forumAnnotations: async () => ({ annotations: [] }),
    forumPage: async () => ({ nextCursor: null, items: [{ appealId: "legacy-appeal", annotationId: "public-annotation", annotationBody: "", authorName: "", createdAt: "2026-10-03", detailsAvailable: false, reason: "", resolvedAt: null, resolutionReason: null, status: "pending", submittedBy: "", tag: "Synthetic label" }] }),
    resolveForumTagAppeal: vi.fn()
  } as unknown as AdminApiClient;
  render(<AdminWorkspace api={api} onLogout={async () => undefined} onReauthenticate={async () => undefined} session={{ accessToken: "token", expiresAt: "2026-10-03T12:00:00.000Z", mode: "oauth", subjectId: "admin" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "论坛治理" }));
  fireEvent.click(await screen.findByRole("button", { name: "#Synthetic label" }));
  expect(await screen.findByText("提交时受众未知，等待作者重新提交材料")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "移除标签" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "维持标签" })).toBeDisabled();
  expect(api.resolveForumTagAppeal).not.toHaveBeenCalled();
});

test("loads only the permitted inbox area for a feedback operator", async () => {
  const governance = vi.fn();
  const inboxFeedback = vi.fn().mockResolvedValue({ items: [], next: null });
  const api = {
    identity: async () => ({ authentication: { fresh: true, methods: ["mfa"] }, principal: { grants: [], roles: ["feedback_operator"], subjectId: "support-operator" } }),
    governance, inboxFeedback
  } as unknown as AdminApiClient;
  render(<AdminWorkspace api={api} onLogout={vi.fn()} onReauthenticate={vi.fn()} session={{ accessToken: "token", expiresAt: "2099-01-01T00:00:00Z", mode: "oauth", subjectId: "support-operator" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "反馈处理" }));
  expect(await screen.findByText("暂无待处理反馈。")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "通知管理" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "账号与角色" })).not.toBeInTheDocument();
  expect(governance).not.toHaveBeenCalled();
  expect(inboxFeedback).toHaveBeenCalledWith("pending", null, expect.any(AbortSignal));
});


const member = { subjectId: "member-1", email: "member@example.test", nickname: "Member", emailVerified: true, status: "active" as const,
  createdAt: "2026-08-06T18:00:00.000Z", grants: [] };
function statusApi() {
  return { identity: vi.fn(async () => ({ authentication: { fresh: true, methods: ["pwd", "mfa"] }, principal: { grants: [], roles: ["platform_admin"], subjectId: "admin" } })),
    modelPolicy: async () => null, retrievalSources: async () => ({ sources: [] }),
    governance: async () => ({ accountStatuses: [], organizations: [], roleGrants: [], supportGrants: [] }),
    audit: async () => ({ events: [], nextBefore: null }), forumAnnotations: async () => ({ annotations: [] }),
    forumTagAppeals: async () => ({ appeals: [] }),
    usageDirectory: vi.fn(async () => ({ count: 1, updatedAt: null, stale: false, complete: true })),
    accounts: vi.fn(async () => ({ accounts: [member], next: null })),
    account: vi.fn(async () => ({ account: { ...member, availableRoles: ["platform_admin"], deletionReason: null, statusUpdatedAt: null, statusReason: null } })),
    accountStatus: vi.fn(async () => undefined) } as unknown as AdminApiClient;
}
function renderStatusWorkspace(api: AdminApiClient) {
  return render(<AdminWorkspace api={api} onLogout={async () => undefined} onReauthenticate={async () => undefined}
    session={{ accessToken: "test-token", expiresAt: "2026-10-13T20:00:00.000Z", mode: "oauth", subjectId: "admin" }} />);
}

test.each([["禁用账号", "disabled"], ["删除账号", "deleted"]])("status change %s requires explicit confirmation and a normalized reason", async (label, value) => {
  const api = statusApi();
  const user = userEvent.setup();
  renderStatusWorkspace(api);
  await user.click(await screen.findByRole("button", { name: "账号与角色" }));
  await user.click(await screen.findByRole("link", { name: member.email }));
  await user.click(await screen.findByRole("button", { name: label }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/member@example.test/)).toBeVisible();
  expect(api.accountStatus).not.toHaveBeenCalled();
  const reason = within(dialog).getByRole("textbox", { name: /变更原因/ });
  await user.type(reason, " short ");
  await user.click(within(dialog).getByRole("button", { name: "确认提交" }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("8–1,000");
  expect(api.accountStatus).not.toHaveBeenCalled();
  await user.clear(reason);
  await user.type(reason, "  Ａpproved synthetic status change  ");
  await user.click(within(dialog).getByRole("button", { name: "确认提交" }));
  await waitFor(() => expect(api.accountStatus).toHaveBeenCalledWith({
    subjectId: "member-1", status: value, reason: "Approved synthetic status change", idempotencyKey: expect.any(String)
  }));
});

test("leaves a failed change in its confirmation and retries with the same operation key", async () => {
  const api = statusApi();
  vi.mocked(api.accountStatus).mockRejectedValue(new AdminApiError(503, { code: "account_lifecycle_pending_retry" }));
  const user = userEvent.setup();
  renderStatusWorkspace(api);
  await user.click(await screen.findByRole("button", { name: "账号与角色" }));
  await user.click(await screen.findByRole("link", { name: member.email }));
  await user.click(await screen.findByRole("button", { name: "删除账号" }));
  const dialog = screen.getByRole("dialog");
  const reason = within(dialog).getByRole("textbox", { name: /变更原因/ });
  await user.type(reason, "Approved synthetic status change");
  const confirm = within(dialog).getByRole("button", { name: "确认提交" });
  await user.click(confirm);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("同一次操作");
  expect(reason).toHaveValue("Approved synthetic status change");
  await user.click(confirm);
  expect(vi.mocked(api.accountStatus).mock.calls[1][0]).toEqual(vi.mocked(api.accountStatus).mock.calls[0][0]);
});

test("restores the directory search when the operator returns from the account detail", async () => {
  const api = statusApi();
  const user = userEvent.setup();
  renderStatusWorkspace(api);
  await user.click(await screen.findByRole("button", { name: "账号与角色" }));
  await user.type(screen.getByRole("textbox", { name: /邮箱或 Subject ID/ }), member.email);
  await user.click(screen.getByRole("button", { name: "查询" }));
  await user.click(await screen.findByRole("link", { name: member.email }));
  await user.click(await screen.findByRole("link", { name: "返回账号列表" }));
  expect(screen.getByRole("textbox", { name: /邮箱或 Subject ID/ })).toHaveValue(member.email);
  expect(await screen.findByRole("link", { name: member.email })).toBeVisible();
  expect(api.accounts).toHaveBeenLastCalledWith({ q: member.email, role: "", status: "", offset: 0 }, expect.any(AbortSignal));
});

test("retrieval picker values preserve the existing named form payload", async () => {
  const api = statusApi();
  api.saveRetrievalSource = vi.fn(async (input) => ({ source: { ...input, sourceId: "new-source", revision: 1, updatedAt: "2026-10-13", updatedBy: "admin" } }));
  const user = userEvent.setup(); renderStatusWorkspace(api);
  await waitFor(() => expect(api.identity).toHaveBeenCalled());
  await user.click(screen.getByRole("button", { name: "文献检索" }));
  const form = screen.getByRole("combobox", { name: "连接器" }).closest("form")!;
  await user.type(within(form).getByRole("textbox", { name: /^名称/ }), "Synthetic source");
  await user.type(within(form).getByRole("textbox", { name: /原因/ }), "Approved synthetic source");
  for (const [label, choice] of [["类型", "网站"], ["连接器", "OpenAlex"], ["状态", "停用"]]) {
    await user.click(within(form).getByRole("combobox", { name: label }));
    await user.click(screen.getByRole("option", { name: choice }));
  }
  expect(Object.fromEntries(new FormData(form))).toMatchObject({ sourceKind: "website", connectorType: "openalex", enabled: "false" });
  await user.click(within(form).getByRole("button", { name: "保存" }));
  await waitFor(() => expect(api.saveRetrievalSource).toHaveBeenCalledWith(expect.objectContaining({ sourceKind: "website", connectorType: "openalex", enabled: false, name: "Synthetic source" })));
});

test.each([[403, "fresh_authentication_required"], [401, "access_token_invalid"]])(
  "reopens an MFA draft after sign-in for %s and waits for confirmation", async (status, code) => {
  const api = statusApi();
  const accountStatus = vi.mocked(api.accountStatus);
  accountStatus.mockRejectedValueOnce(new AdminApiError(status, { code }));
  const onReauthenticate = vi.fn(async () => undefined);
  const session = { accessToken: "token", expiresAt: "2099-01-01T00:00:00Z", mode: "oauth" as const, subjectId: "admin" };
  const workspace = <AdminWorkspace api={api} onLogout={vi.fn()} onReauthenticate={onReauthenticate} session={session} />;
  const user = userEvent.setup();
  const first = render(workspace);
  await user.click(await screen.findByRole("button", { name: "账号与角色" }));
  await user.click(await screen.findByRole("link", { name: member.email }));
  await user.click(await screen.findByRole("button", { name: "禁用账号" }));
  let dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByRole("textbox", { name: /变更原因/ }), "Approved security change");
  await user.click(within(dialog).getByRole("button", { name: "确认提交" }));
  await user.click(await within(dialog).findByRole("button", { name: "重新验证 MFA" }));
  expect(onReauthenticate).toHaveBeenCalledTimes(1);
  first.unmount();
  window.history.replaceState(null, "", "/");
  render(workspace);
  await user.click(await screen.findByRole("button", { name: "核对并继续上次操作" }));
  dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("textbox", { name: /变更原因/ })).toHaveValue("Approved security change");
  expect(accountStatus).toHaveBeenCalledTimes(1);
  await user.click(within(dialog).getByRole("button", { name: "确认提交" }));
  await waitFor(() => expect(accountStatus).toHaveBeenCalledTimes(2));
  expect(accountStatus.mock.calls[1][0]).toEqual(accountStatus.mock.calls[0][0]);
});

test("quota hub opens one destination at a time and saves exact capacity for the selected account", async () => {
  const api = statusApi();
  const quota = {
    configured: false, limitBytes: null, revision: 0, scopeId: member.subjectId, scopeType: "user" as const,
    updatedAt: null, updatedBy: null, usedBytes: 2097152000
  };
  api.quota = vi.fn(async () => ({ quota }));
  api.cloudModelUsage = vi.fn(async () => { throw new Error("offline"); });
  api.saveQuota = vi.fn(async () => ({ quota: { ...quota, configured: true, limitBytes: 1610612736, revision: 1 } }));

  const user = userEvent.setup();
  renderStatusWorkspace(api);
  await user.click(await screen.findByRole("button", { name: "配额" }));
  expect(screen.queryByRole("textbox", { name: "搜索用户" })).toBeNull();
  const overviewCalls = vi.mocked(api.cloudModelUsage).mock.calls.length;
  await user.click(screen.getByRole("button", { name: "管理每日模型额度" }));
  await waitFor(() => expect(api.cloudModelUsage).toHaveBeenCalledTimes(overviewCalls + 1));
  expect(screen.queryByRole("heading", { name: "云端文献存储配额" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "返回配额" }));
  await user.click(screen.getByRole("button", { name: "管理云端文献存储配额" }));
  expect(screen.queryByRole("heading", { name: "每日模型额度" })).toBeNull();

  await user.type(screen.getByRole("textbox", { name: "搜索用户" }), member.email);
  await user.click(await screen.findByRole("button", { name: /member@example.test/ }));
  const amount = await screen.findByRole("textbox", { name: "新上限" });
  expect(amount).toHaveValue("");
  await user.type(amount, "1.5");
  await user.click(screen.getByRole("combobox", { name: "容量单位" }));
  await user.click(screen.getByRole("option", { name: "GiB" }));
  await user.type(screen.getByRole("textbox", { name: "调整原因" }), "  Ａpproved new limit  ");
  await user.click(screen.getByRole("button", { name: "核对变更" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/现有文献会保留/)).toBeVisible();
  expect(api.saveQuota).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "确认保存" }));
  await waitFor(() => expect(api.saveQuota).toHaveBeenCalledWith({
    scopeType: "user", scopeId: member.subjectId, limitBytes: 1610612736,
    reason: "Approved new limit", expectedRevision: 0, idempotencyKey: expect.any(String)
  }));
  expect(await screen.findByText("存储配额已更新。")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "更换账号" }));
  expect(screen.queryByRole("textbox", { name: "新上限" })).toBeNull();
});

test("PDF support creates a scoped grant after confirmation and revokes the selected grant", async () => {
  const api = statusApi();
  const admin = { ...member, subjectId: "admin", email: "admin@example.test", grants: [{ role: "platform_admin", state: "active" }] };
  vi.mocked(api.accounts).mockImplementation(async (input) => ({
    accounts: input.role ? [admin as unknown as typeof member] : [member], next: null
  }));
  const grant = {
    documentId: "doc-001", documentName: "sample.pdf", expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    grantId: "grant-001", grantedAt: new Date().toISOString(), grantedBy: "admin", grantedByEmail: admin.email,
    granteeSubject: "admin", granteeEmail: admin.email, reason: "Investigate PDF failure",
    revokedAt: null, revokedBy: null, revokedReason: null, scopeId: member.subjectId,
    scopeType: "user" as const, scopeName: member.email
  };
  api.supportGrants = vi.fn(async () => ({ grants: [], next: null }));
  api.inspectSupportDocument = vi.fn(async () => ({ document: { documentId: grant.documentId, fileName: grant.documentName } }));
  api.grantSupport = vi.fn(async () => {
    vi.mocked(api.supportGrants).mockResolvedValue({ grants: [grant], next: null });
    return { grant };
  });
  api.revokeSupport = vi.fn(async () => {
    vi.mocked(api.supportGrants).mockResolvedValue({ grants: [], next: null });
    return { grantId: grant.grantId, revoked: true as const };
  });
  const user = userEvent.setup();
  renderStatusWorkspace(api);
  await user.click(await screen.findByRole("button", { name: "PDF 支持授权" }));
  await user.click(screen.getByRole("button", { name: "新建授权" }));
  await user.type(screen.getByRole("textbox", { name: "搜索用户" }), member.email);
  await user.click(await screen.findByRole("button", { name: /member@example.test/ }));
  await user.type(screen.getByRole("textbox", { name: "文献 ID" }), grant.documentId);
  await user.click(screen.getByRole("button", { name: "核对 PDF" }));
  expect(api.inspectSupportDocument).toHaveBeenCalledWith({
    documentId: grant.documentId, scopeType: "user", scopeId: member.subjectId
  });
  await user.type(await screen.findByRole("textbox", { name: "搜索受托管理员" }), admin.email);
  await user.click(await screen.findByRole("button", { name: /admin@example.test/ }));
  await user.type(screen.getByRole("textbox", { name: "授权原因" }), grant.reason);
  await user.click(screen.getByRole("button", { name: "核对授权" }));
  expect(api.grantSupport).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "确认授权" }));
  await user.click(await screen.findByRole("button", { name: "查看授权 grant-001" }));
  expect(api.grantSupport).toHaveBeenCalledWith(expect.objectContaining({
    documentId: grant.documentId, scopeId: member.subjectId, granteeSubject: "admin", durationMinutes: 15
  }));
  expect(screen.getByRole("button", { name: "下载 PDF" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "撤销授权" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByRole("textbox", { name: "撤销原因" }), "Case complete");
  await user.click(within(dialog).getByRole("button", { name: "确认撤销" }));
  await waitFor(() => expect(api.revokeSupport).toHaveBeenCalledWith({
    grantId: grant.grantId, reason: "Case complete", idempotencyKey: expect.any(String)
  }));
});

test("opens a forum record by email, confirms the current version, and follows its trace into audit", async () => {
  const user = userEvent.setup();
  const annotation = { authorId: "member-1", authorName: "Member", id: "annotation-1",
    body: "Public reading note", visibility: "public", updatedAt: "2026-08-07T00:00:00.123456Z", withdrawnAt: null };
  const api = {
    identity: async () => ({ authentication: { fresh: true, methods: ["mfa"] }, principal: { grants: [], roles: ["platform_admin"], subjectId: "admin" } }),
    accounts: vi.fn(async () => ({ accounts: [member], next: null })),
    resolveAccounts: vi.fn(async () => ({ accounts: [member], partial: false })),
    forumPage: vi.fn(async (kind: string) => ({ items: kind === "annotations" ? [annotation] : [], nextCursor: null })),
    moderateForumAnnotation: vi.fn(async () => ({ ok: true, traceId: "trace-public-1" }))
  } as unknown as AdminApiClient;
  render(<AdminWorkspace api={api} onLogout={vi.fn()} onReauthenticate={vi.fn()}
    session={{ accessToken: "token", expiresAt: "2099-01-01T00:00:00Z", mode: "oauth", subjectId: "admin" }} />);

  await user.click(await screen.findByRole("button", { name: "论坛治理" }));
  await user.click(screen.getByRole("tab", { name: "公开批注" }));
  await user.type(screen.getByRole("textbox", { name: "搜索用户" }), "member@example.test");
  await user.click(await screen.findByRole("button", { name: /member@example.test/ }));
  await user.click(await screen.findByRole("button", { name: annotation.body }));
  expect(api.forumPage).toHaveBeenCalledWith("annotations", expect.objectContaining({ subjectId: member.subjectId }), expect.any(AbortSignal));
  await user.click(await screen.findByRole("button", { name: "撤回批注" }));
  const dialog = screen.getByRole("dialog", { name: "确认撤回批注" });
  const reason = within(dialog).getByRole("textbox", { name: "原因" });
  await user.type(reason, "1234567");
  expect(within(dialog).getByRole("button", { name: "确认提交" })).toBeDisabled();
  await user.type(reason, "8");
  await user.click(within(dialog).getByRole("button", { name: "确认提交" }));
  expect(api.moderateForumAnnotation).toHaveBeenCalledWith({
    action: "withdraw", annotationId: annotation.id, expectedUpdatedAt: annotation.updatedAt, reason: "12345678"
  });
  await user.click(await screen.findByRole("button", { name: "查看审计" }));
  await waitFor(() => expect(api.forumPage).toHaveBeenCalledWith("audit",
    expect.objectContaining({ traceId: "trace-public-1" }), expect.any(AbortSignal)));
});
