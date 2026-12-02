import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Field, Input, Spinner, Tab, TabList, Textarea } from "@fluentui/react-components";
import { ArrowSyncRegular, MailRegular, SendRegular } from "@fluentui/react-icons";
import { DisclosureSection } from "../../shared/ui/productPrimitives";
import type { InboxClient, InboxNotice, InboxPage } from "./inboxClient";
import "./inbox.css";

function displayTime(value: string) {
  return new Date(value).toLocaleString();
}

function useInboxPage<Item extends { id: string }>(fetchPage: ((after: string | null, signal: AbortSignal) => Promise<InboxPage<Item>>) | undefined, active: boolean, reloadRequest?: number) {
  const [page, setPage] = useState<InboxPage<Item>>({ items: [], next: null });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController>();
  const load = useRef<(more?: boolean) => void>(() => {});
  const cursor = useRef<string | null>(null);
  useEffect(() => {
    if (!fetchPage || !active) return;
    const requestPage = fetchPage;
    function revalidate(more = false) {
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      setFailed(false);
      setLoading(true);
      void requestPage(more ? cursor.current : null, request.signal).then((incoming) => {
        if (request.signal.aborted) return;
        cursor.current = incoming.next;
        setPage((current) => more ? { ...incoming, items: [...current.items, ...incoming.items.filter((item) => !current.items.some((old) => old.id === item.id))] } : incoming);
      }).catch(() => { if (!request.signal.aborted) setFailed(true); })
        .finally(() => { if (!request.signal.aborted) setLoading(false); });
    }
    load.current = revalidate;
    revalidate();
    return () => { pending.current?.abort(); load.current = () => {}; };
  }, [active, fetchPage, reloadRequest]);
  const reload = useCallback((more?: boolean) => load.current(more), []);
  return { ...page, setPage, loading, failed, load: reload };
}

export function InboxPanel({ client, onLogin, onRead, showNoticesRequest, visible = true }: { client?: InboxClient; onLogin: () => void; onRead: () => void; showNoticesRequest?: number; visible?: boolean }) {
  const [view, setView] = useState<"notices" | "feedback">("notices");
  const [opened, setOpened] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [submitStatus, setSubmitStatus] = useState("");
  const [readError, setReadError] = useState("");
  const draftKey = useRef<string>();
  const lifetime = useRef<AbortController>();
  const reading = useRef(new Set<string>());
  const panelId = useId();
  const notices = useInboxPage(client?.notices, view === "notices", showNoticesRequest);
  const feedback = useInboxPage(client?.feedback, view === "feedback");
  const active = view === "notices" ? notices : feedback;
  const reloadActive = active.load;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!client || !visible) return;
    function refresh() {
      if (document.visibilityState === "hidden") return;
      reloadActive();
    }
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [client, visible, reloadActive]);

  useEffect(() => {
    if (showNoticesRequest) setView("notices");
  }, [showNoticesRequest]);

  async function toggleNotice(notice: InboxNotice) {
    const show = opened !== notice.id;
    setOpened(show ? notice.id : null);
    setReadError("");
    const signal = lifetime.current?.signal;
    if (!show || notice.readAt || !client || !signal || reading.current.has(notice.id)) return;
    reading.current.add(notice.id);
    try {
      await client.markRead(notice.id, signal);
      if (signal.aborted) return;
      notices.setPage((page) => ({ ...page, items: page.items.map((item) => item.id === notice.id ? { ...item, readAt: new Date().toISOString() } : item) }));
      onRead();
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof Error && error.message === "inbox_not_found") {
        notices.setPage((page) => ({ ...page, items: page.items.filter((item) => item.id !== notice.id) }));
        onRead();
      } else setReadError("未能同步已读状态，请重新打开通知重试。");
    } finally {
      reading.current.delete(notice.id);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const signal = lifetime.current?.signal;
    if (!client || !signal || sending || !title.trim() || !body.trim()) return;
    draftKey.current ??= crypto.randomUUID();
    setSending(true);
    setSubmitStatus("");
    try {
      await client.submit({ title, body, idempotencyKey: draftKey.current }, signal);
      if (signal.aborted) return;
      setTitle(""); setBody(""); draftKey.current = undefined;
      setSubmitStatus("反馈已提交。你可以在历史记录中查看处理状态。");
      feedback.load();
    } catch (error) {
      if (!signal.aborted) setSubmitStatus(error instanceof Error && error.message === "inbox_feedback_rate_limit"
        ? "每 24 小时最多提交 5 条反馈。草稿已保留。" : "提交失败，草稿已保留，请稍后重试。");
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }

  return <section className="inbox-panel" aria-label="站内信">
    {!client ? <div className="inbox-empty"><MailRegular aria-hidden="true" /><p>登录 Liteasy 账号后可查看通知和提交反馈。</p><Button onClick={onLogin}>登录</Button></div> : <>
      <header className="inbox-toolbar">
        <TabList selectedValue={view} onTabSelect={(_, data) => setView(data.value === "feedback" ? "feedback" : "notices")}>
          <Tab id={`${panelId}-notice`} aria-controls={`${panelId}-content`} value="notices">平台通知</Tab>
          <Tab id={`${panelId}-feedback`} aria-controls={`${panelId}-content`} value="feedback">我的反馈</Tab>
        </TabList>
        <Button appearance="subtle" icon={<ArrowSyncRegular />} disabled={active.loading} onClick={() => { active.load(); onRead(); }}>刷新</Button>
      </header>
      <div role="tabpanel" id={`${panelId}-content`} aria-labelledby={`${panelId}-${view === "notices" ? "notice" : "feedback"}`}>
        {view === "notices" ? <>
          {readError && <p role="alert">{readError}</p>}
          {notices.items.length > 0 ? <ul className="inbox-list">
            {notices.items.map((notice) => <li key={notice.id}>
              <Button className="inbox-notice" appearance="subtle" aria-expanded={opened === notice.id} aria-controls={`${panelId}-${notice.id}`} onClick={() => void toggleNotice(notice)}>
                <span className="inbox-item-title">{notice.title}</span><Badge appearance="outline">{notice.tag}</Badge>
                {!notice.readAt && <Badge appearance="tint">未读</Badge>}
                <time dateTime={notice.publishedAt}>{displayTime(notice.publishedAt)}</time>
              </Button>
              <div id={`${panelId}-${notice.id}`} hidden={opened !== notice.id} className="inbox-body">{opened === notice.id ? notice.body : null}</div>
            </li>)}
          </ul> : !notices.loading && !notices.failed && <p>暂无平台通知。</p>}
        </> : <>
          <form className="inbox-compose" onSubmit={(event) => void submit(event)}>
            <Field label="反馈标题" required><Input value={title} maxLength={120} disabled={sending} onChange={(_, data) => { setTitle(data.value); draftKey.current = undefined; }} /></Field>
            <Field label="反馈内容" hint="请勿填写密码、API 密钥或文献中的敏感内容。" required><Textarea value={body} maxLength={4000} rows={5} resize="vertical" disabled={sending} onChange={(_, data) => { setBody(data.value); draftKey.current = undefined; }} /></Field>
            <div><Button appearance="primary" type="submit" icon={<SendRegular />} disabled={sending || !title.trim() || !body.trim()}>{sending ? "提交中" : "提交反馈"}</Button></div>
            {submitStatus && <p role="status">{submitStatus}</p>}
          </form>
          <h3>历史反馈</h3>
          {feedback.items.length > 0 ? <ul className="inbox-list">
            {feedback.items.map((item) => <li key={item.id}>
              <DisclosureSection icon={null} title={<span className="inbox-feedback-heading">
                <span className="inbox-item-title">{item.title}</span>
                <Badge appearance="outline">{item.status === "resolved" ? "已处理" : "待处理"}</Badge>
                <time dateTime={item.createdAt}>{displayTime(item.createdAt)}</time>
              </span>}>
                <p className="inbox-body">{item.body}</p>
              </DisclosureSection>
            </li>)}
          </ul> : !feedback.loading && !feedback.failed && <p>暂无反馈记录。</p>}
        </>}
        {active.loading && <Spinner size="tiny" label="加载中" />}
        {active.failed && <p role="alert">无法加载站内信，请检查网络后刷新。</p>}
        {active.next && <Button disabled={active.loading} onClick={() => active.load(true)}>加载更多</Button>}
      </div>
    </>}
  </section>;
}
