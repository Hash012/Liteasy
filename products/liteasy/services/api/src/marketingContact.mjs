import { createHash } from "node:crypto";
import nodemailer from "nodemailer";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const kinds = new Map([["team", "加入开发团队"], ["business", "洽谈商业合作"], ["beta", "参与内测计划"], ["feedback", "反馈意见建议"]]);
const methods = new Map([["wechat", "微信"], ["qq", "QQ"], ["phone", "电话"], ["email", "电子邮箱"]]);

export class MarketingContactError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function loadMarketingContactConfig(env) {
  const read = (key) => env[`LITEASY_CONTACT_${key}`]?.trim();
  const origin = read("ORIGIN");
  if (!origin) return undefined;
  const invalid = (field) => { throw new Error(`cloud_config_invalid: LITEASY_CONTACT_${field}`); };
  if ((!URL.canParse(origin) || new URL(origin).origin !== origin) || !origin.startsWith("https://")) invalid("ORIGIN");
  const host = read("SMTP_HOST");
  const port = Number(read("SMTP_PORT") || 465);
  const user = read("SMTP_USER");
  const pass = env.LITEASY_CONTACT_SMTP_PASSWORD;
  const from = read("FROM");
  const to = read("TO");
  const qrUrl = read("BETA_QR_URL");
  if (!host) invalid("SMTP_HOST");
  if (!Number.isInteger(port) || ![465, 587].includes(port)) invalid("SMTP_PORT");
  if (!user) invalid("SMTP_USER");
  if (!pass?.trim()) invalid("SMTP_PASSWORD");
  if (!emailPattern.test(from ?? "")) invalid("FROM");
  if (!emailPattern.test(to ?? "")) invalid("TO");
  if (qrUrl && (!URL.canParse(qrUrl) || new URL(qrUrl).protocol !== "https:")) invalid("BETA_QR_URL");
  return { origin, host, port, user, pass, from, to, qrUrl };
}

export function parseContactApplication(body) {
  const invalid = (message = "请检查必填项和联系方式后重试。") => { throw new MarketingContactError(400, message); };
  if (!kinds.has(body.kind) ||
      typeof body.requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)) invalid();
  const field = (key, max) => {
    const value = typeof body[key] === "string" ? body[key].trim() : "";
    if (!value || value.length > max || value.includes("\0")) invalid();
    return value;
  };
  const feedback = body.kind === "feedback";
  const anonymous = feedback && (body.method === undefined || body.method === "") &&
    (body.contact === undefined || (typeof body.contact === "string" && body.contact.trim() === ""));
  if (!anonymous && !methods.has(body.method)) invalid("请选择一种联系方式。");
  const contact = anonymous ? undefined : field("contact", 254);
  if (body.method === "email" && !emailPattern.test(contact)) invalid("请输入有效的电子邮箱。");
  if (body.method === "qq" && !/^\d+$/.test(contact)) invalid("QQ 号只能填写数字。");
  if (body.method === "phone" && (!/^\+?[\d ().-]+$/.test(contact) || !/\d/.test(contact))) invalid("请检查电话号码格式。");
  const application = { kind: body.kind };
  if (!anonymous) Object.assign(application, { method: body.method, contact });
  if (!feedback) Object.assign(application, { name: field("name", 80), organization: field("organization", 160) });
  if (body.kind === "beta") {
    if (body.confirmed !== true) invalid("请先确认内测计划说明。");
  } else application.intent = field("intent", 2000);
  return { id: body.requestId, application };
}

export class MarketingContactService {
  constructor(pool, config) {
    this.pool = pool;
    this.config = config;
  }

  async submit(body, { origin, clientIp }) {
    if (origin !== this.config.origin) throw new MarketingContactError(403, "请从官方网站提交申请。");
    const { id, application } = parseContactApplication(body);
    const clientHash = createHash("sha256").update(clientIp).digest("hex");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('marketing-contact-submit'))");
      const payload = JSON.stringify(application);
      const { rows: [existing] } = await client.query(
        "SELECT application = $2::jsonb AS same FROM marketing_contact_applications WHERE id = $1", [id, payload]
      );
      if (existing && !existing.same) throw new MarketingContactError(409, "申请编号冲突，请关闭表单后重试。");
      if (!existing) {
        const { rows: [counts] } = await client.query(`
          SELECT count(*) FILTER (WHERE client_hash = $1)::int AS personal,
            count(*) FILTER (WHERE created_at > now() - interval '1 minute')::int AS global
          FROM marketing_contact_applications WHERE created_at > now() - interval '10 minutes'
        `, [clientHash]);
        if (counts.personal >= 5 || counts.global >= 30) throw new MarketingContactError(429, "提交过于频繁，请十分钟后重试。");
        await client.query("INSERT INTO marketing_contact_applications (id, application, client_hash) VALUES ($1, $2, $3)", [id, payload, clientHash]);
      }
      await client.query("COMMIT");
      return { ok: true, ...(application.kind === "beta" && this.config.qrUrl ? { qrUrl: this.config.qrUrl } : {}) };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}

export function formatContactMail(row, { from, to }) {
  const entry = row.application;
  const feedback = entry.kind === "feedback";
  return {
    from, to,
    messageId: `<liteasy-contact-${row.id}@${from.split("@").at(-1)}>`,
    subject: `[Liteasy] ${kinds.get(entry.kind)}${feedback ? "" : "申请"}`,
    text: [
      `${feedback ? "反馈" : "申请"}编号：${row.id}`, `提交时间：${new Date(row.created_at).toISOString()}`,
      ...(!feedback ? [`姓名：${entry.name}`, `${entry.kind === "business" ? "学校/企事业单位" : "学校/企业"}：${entry.organization}`] : []),
      entry.contact ? `联系方式（${methods.get(entry.method)}）：${entry.contact}` : "联系方式：未提供",
      ...(entry.intent ? [`${feedback ? "意见/建议" : "意向说明"}：${entry.intent}`] : [])
    ].join("\n")
  };
}

export function startContactMailer(pool, config) {
  if (!config) return async () => {};
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: config.port === 587,
    auth: { user: config.user, pass: config.pass },
    dnsTimeout: 10000, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000
  });
  let active;
  const tick = async () => {
    // A lease allows recovery after restart; SMTP delivery can be repeated if a process dies after acceptance.
    const { rows: [row] } = await pool.query(`
      UPDATE marketing_contact_applications SET attempts = attempts + 1,
        next_attempt_at = now() + interval '1 minute' * least(60, power(2, least(attempts, 6)))
      WHERE id = (SELECT id FROM marketing_contact_applications
        WHERE email_sent_at IS NULL AND next_attempt_at <= now()
        ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, application, attempts, created_at
    `);
    if (!row) return;
    try {
      await transport.sendMail(formatContactMail(row, config));
      await pool.query("UPDATE marketing_contact_applications SET email_sent_at = now() WHERE id = $1 AND attempts = $2", [row.id, row.attempts]);
    } catch {
      if (row.attempts === 1 || row.attempts % 5 === 0) console.error("[marketing-contact] email_delivery_failed", row.id, row.attempts);
    }
  };
  const timer = setInterval(() => {
    if (!active) active = tick().catch(() => console.error("[marketing-contact] outbox_poll_failed")).finally(() => { active = undefined; });
  }, 2000);
  timer.unref();
  return async () => { clearInterval(timer); await active; transport.close(); };
}
