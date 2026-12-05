import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import test from "node:test";
import { createCloudRequestHandler } from "./server.mjs";
import { formatContactMail, MarketingContactService } from "./marketingContact.mjs";

test("public contact submissions require the correct fields and confirm beta before saving", async (t) => {
  const saved = new Map();
  const pool = { async connect() {
    return {
      async query(sql, args) {
        if (sql.startsWith("SELECT application")) {
          return { rows: saved.has(args[0]) ? [{ same: saved.get(args[0]) === args[1] }] : [] };
        }
        if (sql.includes("SELECT count")) return { rows: [{ personal: saved.size, global: saved.size }] };
        if (sql.startsWith("INSERT")) saved.set(args[0], args[1]);
        return { rows: [] };
      },
      release() {}
    };
  } };
  const config = { marketingContact: { origin: "https://staging.example.com", qrUrl: "https://example.com/group.png" } };
  const service = new MarketingContactService(pool, config.marketingContact);
  const server = http.createServer(createCloudRequestHandler({ marketingContact: service }, config));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });

  const base = { name: "测试姓名", organization: "测试大学", method: "email", contact: "reader@example.com" };
  const submit = (payload, origin = config.marketingContact.origin) => fetch(
    `http://127.0.0.1:${server.address().port}/api/contact-applications`,
    { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(payload) }
  );
  const beta = { ...base, kind: "beta", requestId: randomUUID() };
  assert.equal((await submit({ ...beta, confirmed: true }, "https://other.example.com")).status, 403);
  assert.equal((await submit(beta)).status, 400);
  assert.equal((await submit({ ...base, kind: "team", requestId: randomUUID() })).status, 400);
  assert.equal(saved.size, 0);
  assert.deepEqual(await (await submit({ ...beta, confirmed: true })).json(), { ok: true, qrUrl: config.marketingContact.qrUrl });
  assert.equal((await submit({ ...beta, confirmed: true })).status, 200);
  assert.equal((await submit({ ...beta, confirmed: true, name: "不同申请" })).status, 409);
  for (const kind of ["team", "business"]) {
    const requestId = randomUUID();
    const response = await submit({ ...base, kind, intent: "测试说明", requestId });
    assert.deepEqual(await response.json(), { ok: true });
    const mail = formatContactMail({ id: requestId, created_at: new Date(), application: JSON.parse(saved.get(requestId)) },
      { from: "sender@example.com", to: "operator@example.com" });
    assert.match(mail.subject, kind === "team" ? /加入开发团队/ : /洽谈商业合作/);
    assert.match(mail.text, /意向说明：测试说明/);
    assert.equal(mail.to, "operator@example.com");
  }
  const requestId = randomUUID();
  const feedback = { kind: "feedback", requestId, intent: "希望增加阅读进度提示。" };
  assert.equal((await submit({ ...feedback, intent: " " })).status, 400);
  assert.equal((await submit({ ...feedback, method: "email" })).status, 400);
  assert.equal((await submit({ ...feedback, contact: "reader@example.com" })).status, 400);
  assert.equal((await submit({ ...feedback, method: "", contact: "" })).status, 200);
  const application = JSON.parse(saved.get(requestId));
  assert.deepEqual(application, { kind: "feedback", intent: feedback.intent });
  const mail = formatContactMail({ id: requestId, created_at: new Date(), application },
    { from: "sender@example.com", to: "operator@example.com" });
  assert.equal(mail.subject, "[Liteasy] 反馈意见建议");
  assert.match(mail.text, /联系方式：未提供/);
  assert.match(mail.text, /意见\/建议：希望增加阅读进度提示。/);
  assert.doesNotMatch(mail.text, /姓名|undefined/);
  const followupId = randomUUID();
  assert.equal((await submit({ ...feedback, requestId: followupId, method: "email", contact: base.contact })).status, 200);
  assert.equal(JSON.parse(saved.get(followupId)).contact, base.contact);
  assert.equal(saved.size, 5);
});
