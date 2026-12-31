import { authorizeManagementRequest } from "./authorization.mjs";
import { IdentityManagementError } from "./keycloakClient.mjs";

const statuses = new Set(["active", "disabled", "deleted"]);

function send(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
    "content-type": "application/json; charset=utf-8"
  });
  response.end(payload);
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > 16 * 1024) throw new IdentityManagementError("request_too_large", 413);
    chunks.push(bytes);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new IdentityManagementError("request_body_invalid", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IdentityManagementError("request_body_invalid", 400);
  }
  return parsed;
}

function decodeSubjectId(encoded) {
  let subjectId;
  try {
    subjectId = decodeURIComponent(encoded);
  } catch {
    throw new IdentityManagementError("identity_subject_invalid", 400);
  }
  if (!/^[A-Za-z0-9._:-]{1,300}$/.test(subjectId)) {
    throw new IdentityManagementError("identity_subject_invalid", 400);
  }
  return subjectId;
}

function parseNonNegativeInteger(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return NaN;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : NaN;
}

function requiredHeader(request, name, pattern, code) {
  const value = request.headers[name];
  if (typeof value !== "string" || !pattern.test(value)) throw new IdentityManagementError(code, 400);
  return value;
}

export function createIdentityManagementHandler(config, keycloak, dependencies = {}) {
  const authorize = dependencies.authorize ?? authorizeManagementRequest;
  return async function handler(request, response) {
    try {
      const url = new URL(request.url ?? "/", "http://identity-management.local");
      if (request.method === "GET" && url.pathname === "/healthz") {
        send(response, 200, { status: "ok" });
        return;
      }
      if (request.method === "GET" && url.pathname === "/readyz") {
        await keycloak.verifyReadiness();
        send(response, 200, { dependencies: { keycloakAdminApi: true }, status: "ready" });
        return;
      }
      if (request.method === "GET" && url.pathname === "/v1/default-notice/eligibility") {
        await authorize(request.headers.authorization, config.authorization, dependencies.fetchImpl, ["accounts:read"]);
        send(response, 200, { requireVerified: await keycloak.defaultNoticeEmailVerification() });
        return;
      }
      if (request.method === "GET" && url.pathname === "/v1/default-notice/events") {
        await authorize(request.headers.authorization, config.authorization, dependencies.fetchImpl, ["accounts:read"]);
        const params = Object.fromEntries(["from", "to", "first", "max"].map((name) => [
          name,
          parseNonNegativeInteger(url.searchParams.get(name))
        ]));
        if (!Object.values(params).every(Number.isSafeInteger) || params.from < 0 || params.to < params.from ||
            params.first < 0 || params.max < 1 || params.max > 100) {
          throw new IdentityManagementError("account_event_query_invalid", 400);
        }
        send(response, 200, { subjects: await keycloak.defaultNoticeRegistrationEvents(params) });
        return;
      }
      if (request.method === "GET" && url.pathname === "/v1/account-directory/count") {
        await authorize(request.headers.authorization, config.authorization, dependencies.fetchImpl, ["accounts:read"]);
        send(response, 200, { count: await keycloak.countAccounts() });
        return;
      }
      const accountMatch = /^\/v1\/accounts\/((?:[A-Za-z0-9._:-]|%3A){1,300})$/i.exec(url.pathname);
      if (request.method === "GET" && (url.pathname === "/v1/accounts" || accountMatch)) {
        await authorize(request.headers.authorization, config.authorization, dependencies.fetchImpl, ["accounts:read"]);
        if (accountMatch) {
          const account = await keycloak.getAccount(decodeSubjectId(accountMatch[1]));
          send(response, account ? 200 : 404, account ? { account } : { code: "identity_subject_not_found" });
        } else {
          const rawFirst = url.searchParams.get("first");
          const rawMax = url.searchParams.get("max");
          const first = rawFirst === null ? 0 : parseNonNegativeInteger(rawFirst);
          const max = rawMax === null ? 50 : parseNonNegativeInteger(rawMax);
          const email = url.searchParams.get("email") ?? "";
          if (!Number.isSafeInteger(first) || first < 0 || first > 2_147_483_647 ||
              !Number.isSafeInteger(max) || max < 1 || max > 100 || email.length > 320) {
            throw new IdentityManagementError("account_directory_query_invalid", 400);
          }
          send(response, 200, { accounts: await keycloak.listAccounts({
            email, exact: url.searchParams.get("exact") === "true", first, max
          }) });
        }
        return;
      }
      const match = /^\/v1\/accounts\/([^/]+)\/status$/.exec(url.pathname);
      if (request.method !== "POST" || !match) {
        send(response, 404, { code: "route_not_found" });
        return;
      }
      await authorize(request.headers.authorization, config.authorization, dependencies.fetchImpl);
      const subjectId = decodeSubjectId(match[1]);
      requiredHeader(request, "x-idempotency-key", /^[A-Za-z0-9._:-]{8,200}$/, "idempotency_key_invalid");
      requiredHeader(request, "x-trace-id", /^[A-Za-z0-9._:-]{1,300}$/, "trace_id_invalid");
      const body = await readJson(request);
      if (!statuses.has(body.status)) throw new IdentityManagementError("account_status_invalid", 400);
      if (typeof body.reason !== "string" || body.reason.trim().length < 8 || body.reason.trim().length > 1000) {
        throw new IdentityManagementError("account_reason_invalid", 400);
      }
      send(response, 200, await keycloak.setStatus(subjectId, body.status));
    } catch (error) {
      const known = error instanceof IdentityManagementError;
      send(response, known ? error.status : 500, {
        code: known ? error.code : "identity_management_internal_error"
      });
    }
  };
}
