import { useEffect, useState } from "react";
import { Button, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { ArrowSyncRegular } from "@fluentui/react-icons";
import type { AccountSession } from "../account/account.types";
import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";
import { loadStoredAccountSession } from "../account/accountSessionStorage";
import { cloudModelUsageChanged } from "./modelHttpClient";
import "./cloudModelUsage.css";

type UsageDay = { day: string; inputTokens: number; outputTokens: number; cachedTokens: number; totalTokens: number };
type Usage = {
  days: UsageDay[];
  resetsAt: string;
  today: UsageDay & { limitTokens: number; remainingTokens: number; reservedTokens: number };
};

function isUsage(value: unknown): value is Usage {
  const usage = value as Usage | null;
  const validAmount = (amount: number) => Number.isSafeInteger(amount) && amount >= 0;
  const validDay = (day: UsageDay) => Boolean(day && typeof day.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day.day) &&
    [day.inputTokens, day.outputTokens, day.cachedTokens, day.totalTokens].every(validAmount));
  return Boolean(usage && Array.isArray(usage.days) && usage.days.length === 7 && usage.days.every(validDay) &&
    validDay(usage.today) && [usage.today.limitTokens, usage.today.remainingTokens, usage.today.reservedTokens].every(validAmount) &&
    Number.isFinite(Date.parse(usage.resetsAt)));
}

const number = new Intl.NumberFormat("zh-CN");

function AccountUsage({ endpoint, userId, issuer }: { endpoint: string; userId: string; issuer?: string }) {
  const [usage, setUsage] = useState<Usage>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const reload = () => setRefresh((count) => count + 1);
    window.addEventListener(cloudModelUsageChanged, reload);
    window.addEventListener("online", reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(cloudModelUsageChanged, reload);
      window.removeEventListener("online", reload);
      window.removeEventListener("focus", reload);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true);
    setFailed(false);
    async function load() {
      try {
        const session = loadStoredAccountSession();
        if (!session || session.userId !== userId || session.issuer !== issuer || session.endpoint !== endpoint) throw new Error();
        const url = new URL(endpoint);
        if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error();
        const response = await accountAuthenticatedFetch(`${endpoint.replace(/\/+$/, "")}/v1/model/usage`, {
          headers: { Authorization: `Bearer ${session.sessionId}` }, redirect: "error", signal: controller.signal
        });
        if (!response.ok) throw new Error();
        const data: unknown = await response.json();
        if (!isUsage(data)) throw new Error();
        if (controller.signal.aborted) return;
        setUsage(data);
        const next = Math.max(1_000, Math.min(60_000, Date.parse(data.resetsAt) - Date.now() + 250));
        timer = setTimeout(() => setRefresh((count) => count + 1), next);
      } catch {
        if (!controller.signal.aborted) { setUsage(undefined); setFailed(true); }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [endpoint, issuer, refresh, userId]);

  return <>
    <Button icon={<ArrowSyncRegular />} disabled={loading} onClick={() => setRefresh((count) => count + 1)}>刷新用量</Button>
    {loading && !usage ? <Spinner size="tiny" label="正在读取云端用量…" /> : null}
    {failed ? <p role="alert">无法读取云端用量，请检查网络后重试。</p> : null}
    {usage ? <>
      <dl className="cloud-model-usage-summary">
        <div><dt>今日已用 / 额度</dt><dd>{number.format(usage.today.totalTokens)} / {number.format(usage.today.limitTokens)}</dd></div>
        <div><dt>可用</dt><dd>{number.format(usage.today.remainingTokens)}</dd></div>
        <div><dt>预留及待确认</dt><dd>{number.format(usage.today.reservedTokens)}</dd></div>
      </dl>
      <div className="cloud-model-usage-history">
        <Table size="small" aria-label="近 7 天云端模型用量（tokens）">
          <TableHeader><TableRow>{["北京时间", "总计", "输入", "输出", "输入中缓存命中"].map((label) => <TableHeaderCell key={label}>{label}</TableHeaderCell>)}</TableRow></TableHeader>
          <TableBody>{usage.days.map((day) => <TableRow key={day.day}>
            <TableCell>{day.day}{day.day === usage.today.day ? "（今天）" : ""}</TableCell>
            {[day.totalTokens, day.inputTokens, day.outputTokens, day.cachedTokens].map((amount, index) => <TableCell key={index}>{number.format(amount)}</TableCell>)}
          </TableRow>)}</TableBody>
        </Table>
      </div>
    </> : null}
  </>;
}

export function CloudModelUsagePanel({ session }: { session?: AccountSession | null }) {
  return <section className="cloud-model-usage" aria-label="云端模型用量">
    <h3>云端模型用量</h3>
    <p>每天免费 500 万 tokens，北京时间 00:00 重置。总用量为输入和输出之和，缓存命中不重复计算。自设 API 不计入。</p>
    {session?.endpoint && session.userId
      ? <AccountUsage key={JSON.stringify([session.endpoint, session.issuer, session.userId])} endpoint={session.endpoint} userId={session.userId} issuer={session.issuer} />
      : <p>登录 Liteasy 云端账号后查看今日及近 7 天用量。</p>}
  </section>;
}
