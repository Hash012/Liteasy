import { useEffect, useState } from "react";
import { Button } from "@fluentui/react-components";
import { AccountLabel, useAccountLabels } from "./AccountLabel";
import type { AdminApiClient } from "./api";
import type { AdminIdentity, UsageMetric } from "./types";

function DirectoryMetric({ api, refreshKey }: { api: AdminApiClient; refreshKey: number }) {
  const [metric, setMetric] = useState<UsageMetric>();
  const [failed, setFailed] = useState(false);
  const [syncRequest, setSyncRequest] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const result = await api.usageDirectory(controller.signal);
        if (controller.signal.aborted) return;
        setMetric(result);
        setFailed(false);
        setRefreshing(Boolean(result.syncing));
        if (result.syncing) timer = setTimeout(() => void read(), 2000);
      } catch {
        if (!controller.signal.aborted) { setFailed(true); setRefreshing(false); }
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, refreshKey, syncRequest]);
  return <div className="admin-metric"><span>用户数量</span>
    <strong>{metric?.count?.toLocaleString() ?? (metric || failed ? "暂不可用" : "正在查询")}</strong>
    <div className="admin-action-row">
      <Button size="small" appearance="subtle" disabled={refreshing} onClick={() => {
        setRefreshing(true);
        void api.refreshUsageDirectory().then(() => setSyncRequest((value) => value + 1))
          .catch(() => { setFailed(true); setRefreshing(false); });
      }}>{refreshing ? "同步中…" : "刷新用户数量"}</Button>
      {metric?.updatedAt && <small>更新于 {new Date(metric.updatedAt).toLocaleString("zh-CN")}</small>}
      {(metric?.stale || failed) && <small role="status">数据待同步</small>}
    </div>
  </div>;
}

export function OverviewView({ api, identity, refreshKey, open }: {
  api: AdminApiClient; identity: AdminIdentity; refreshKey: number;
  open: (page: "quotas" | "diagnostics" | "feedback" | "forum") => void;
}) {
  const admin = identity.principal.roles.includes("platform_admin");
  const feedback = admin || identity.principal.roles.includes("feedback_operator");
  const [metrics, setMetrics] = useState<Record<string, { value?: string; at?: number }>>({});
  const [posts, setPosts] = useState<UsageMetric | null>();
  const account = useAccountLabels(api, admin ? [identity.principal.subjectId] : []);
  useEffect(() => {
    const controller = new AbortController();
    const now = Date.now();
    function load(key: string, reader: () => Promise<string>) {
      void Promise.resolve().then(reader).then((value) => {
        if (!controller.signal.aborted) setMetrics((current) => ({ ...current, [key]: { value, at: Date.now() } }));
      }).catch(() => {
        if (!controller.signal.aborted) setMetrics((current) => ({ ...current, [key]: {} }));
      });
    }
    if (admin) {
      load("quotas", async () => {
        const { today } = await api.cloudModelUsage();
        return today.meteringEnabled ? `${today.totalTokens.toLocaleString()} / ${today.limitTokens.toLocaleString()}` : "云模型额度计量未启用";
      });
      load("diagnostics", async () => (await api.aiErrorSummary({
        from: new Date(now - 86_400_000).toISOString(), to: new Date(now).toISOString()
      }, controller.signal)).attempts.toLocaleString());
      void Promise.resolve().then(() => api.forumPublicPostCount(controller.signal))
        .then((result) => { if (!controller.signal.aborted) setPosts(result); })
        .catch(() => { if (!controller.signal.aborted) setPosts(null); });
      load("forum", async () => String((await api.forumPendingCount(controller.signal)).count));
    }
    if (feedback) load("feedback", async () => String((await api.feedbackPendingCount(controller.signal)).count));
    return () => controller.abort();
  }, [admin, api, feedback, refreshKey]);

  const cards = [
    ...(admin ? [{ key: "quotas", title: "今日模型用量（北京时间）" }, { key: "diagnostics", title: "最近 24 小时 AI 失败" },
      { key: "forum", title: "待处理公开标签申诉" }] as const : []),
    ...(feedback ? [{ key: "feedback", title: "待处理反馈" }] as const : [])
  ];
  return <div className="admin-view">
    {cards.length > 0 && <div className="admin-metrics">{cards.map(({ key, title }) => {
      const metric = metrics[key];
      return <div className="admin-metric" key={key}><span>{title}</span>
        <strong>{metric?.value ?? (metric ? "暂不可用" : "正在查询")}</strong>
        <div className="admin-action-row"><Button size="small" appearance="subtle" onClick={() => open(key)}>查看详情</Button>
          {metric?.at && <small>更新于 {new Date(metric.at).toLocaleTimeString("zh-CN")}</small>}</div>
      </div>;
    })}{admin && <>
      <DirectoryMetric api={api} refreshKey={refreshKey} />
      <div className="admin-metric"><span>公开帖子数量</span>
        <strong>{posts?.count?.toLocaleString() ?? (posts === undefined ? "正在查询" : "暂不可用")}</strong>
        <div className="admin-action-row"><Button size="small" appearance="subtle" onClick={() => open("forum")}>查看详情</Button>
          {posts?.updatedAt && <small>更新于 {new Date(posts.updatedAt).toLocaleTimeString("zh-CN")}</small>}</div>
      </div>
    </>}</div>}
    <section className="admin-section"><h2>当前身份</h2>
      <AccountLabel subject={identity.principal.subjectId} account={account.accounts[identity.principal.subjectId]} />
      <p>{identity.principal.roles.join(" · ")}</p>
    </section>
  </div>;
}
