import { AccountLifecycleError } from "./accountLifecycleError.mjs";

function isDirectoryAccount(account) {
  return typeof account?.subjectId === "string" && /^[A-Za-z0-9._:-]{1,300}$/.test(account.subjectId) &&
    typeof account.enabled === "boolean" && typeof account.emailVerified === "boolean" &&
    (account.email === null || typeof account.email === "string") &&
    (account.nickname === null || typeof account.nickname === "string") &&
    (account.createdAt === undefined || (typeof account.createdAt === "string" && Number.isFinite(Date.parse(account.createdAt))));
}

const productAudiences = Object.freeze(["intuecho-web", "liteasy-admin", "liteasy-desktop", "liteasy-mobile"]);

// Reuse the same exact audience and subject checks for network and persisted receipts.
export function validateIdentityStatusReceipt(body, input) {
  const updatedAt = new Date(body?.updatedAt);
  if (
    body?.subjectId !== input.subjectId || body.status !== input.status ||
    typeof body.updatedAt !== "string" || !Number.isFinite(updatedAt.getTime())
  ) {
    throw new AccountLifecycleError("identity_management_invalid_response", 503);
  }
  if (input.status !== "active") {
    const revoked = Array.isArray(body.revokedAudiences)
      ? [...new Set(body.revokedAudiences)].sort()
      : [];
    if (
      body.allSessionsRevoked !== true ||
      JSON.stringify(revoked) !== JSON.stringify([...productAudiences].sort())
    ) {
      throw new AccountLifecycleError("identity_session_revocation_unconfirmed", 503);
    }
  }
  return Object.freeze({
    allSessionsRevoked: body.allSessionsRevoked === true,
    revokedAudiences: input.status === "active" ? [] : [...productAudiences],
    status: body.status,
    subjectId: body.subjectId,
    updatedAt: updatedAt.toISOString()
  });
}

async function responseJson(response, code) {
  if (!response.ok) throw new AccountLifecycleError(code, 503);
  try {
    return await response.json();
  } catch {
    throw new AccountLifecycleError("identity_management_invalid_response", 503);
  }
}

export class IdentityAdminClient {
  constructor(config, { fetchImpl = fetch } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async #accessToken(scope = "accounts:write sessions:revoke") {
    const credentials = Buffer.from(
      `${this.config.managementClientId}:${this.config.managementClientSecret}`,
      "utf8"
    ).toString("base64");
    let response;
    try {
      response = await this.fetchImpl(this.config.tokenUrl, {
        body: new URLSearchParams({
          grant_type: "client_credentials",
          scope
        }),
        headers: {
          authorization: `Basic ${credentials}`,
          "content-type": "application/x-www-form-urlencoded"
        },
        method: "POST",
        signal: AbortSignal.timeout(5_000)
      });
    } catch {
      throw new AccountLifecycleError("identity_management_unavailable", 503);
    }
    const body = await responseJson(response, "identity_management_unavailable");
    if (
      typeof body.access_token !== "string" || !body.access_token ||
      String(body.token_type).toLowerCase() !== "bearer"
    ) {
      throw new AccountLifecycleError("identity_management_invalid_response", 503);
    }
    return body.access_token;
  }

  async #readDirectory(path, allowMissing = false, resource = "/v1/accounts") {
    const token = await this.#accessToken("accounts:read");
    let response;
    try {
      response = await this.fetchImpl(`${this.config.managementUrl}${resource}${path}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(12_000)
      });
    } catch {
      throw new AccountLifecycleError("account_directory_unavailable", 503);
    }
    if (allowMissing && response.status === 404) {
      const body = await response.json().catch(() => null);
      if (body?.code === "identity_subject_not_found") return null;
      throw new AccountLifecycleError("account_directory_unavailable", 503);
    }
    return responseJson(response, "account_directory_unavailable");
  }

  async countAccounts() {
    const { count } = await this.#readDirectory("", false, "/v1/account-directory/count");
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new AccountLifecycleError("identity_management_invalid_response", 503);
    }
    return count;
  }

  async listAccounts({ email, exact = false, first, max }) {
    const params = new URLSearchParams({ first: String(first), max: String(max) });
    if (email) {
      params.set("email", email);
      params.set("exact", String(exact));
    }
    const { accounts } = await this.#readDirectory(`?${params}`);
    if (!Array.isArray(accounts) || accounts.length > max || !accounts.every(isDirectoryAccount)) {
      throw new AccountLifecycleError("identity_management_invalid_response", 503);
    }
    return accounts;
  }

  async defaultNoticeEmailVerification() {
    const { requireVerified } = await this.#readDirectory("", false, "/v1/default-notice/eligibility");
    if (typeof requireVerified !== "boolean") throw new AccountLifecycleError("identity_management_invalid_response", 503);
    return requireVerified;
  }

  async defaultNoticeRegistrationEvents({ from, to, first, max }) {
    const params = new URLSearchParams({ from, to, first, max });
    const { subjects } = await this.#readDirectory(`?${params}`, false, "/v1/default-notice/events");
    if (!Array.isArray(subjects) || subjects.length > max || subjects.some((id) =>
      typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,300}$/.test(id))) {
      throw new AccountLifecycleError("identity_management_invalid_response", 503);
    }
    return subjects;
  }

  async getAccount(subjectId) {
    const result = await this.#readDirectory(`/${encodeURIComponent(subjectId)}`, true);
    if (result === null) return null;
    if (result.account?.subjectId !== subjectId || !isDirectoryAccount(result.account)) {
      throw new AccountLifecycleError("identity_management_invalid_response", 503);
    }
    return result.account;
  }

  async setAccountStatus(input) {
    const accessToken = await this.#accessToken();
    let response;
    try {
      response = await this.fetchImpl(
        `${this.config.managementUrl}/v1/accounts/${encodeURIComponent(input.subjectId)}/status`,
        {
          body: JSON.stringify({ reason: input.reason, status: input.status }),
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
            "x-idempotency-key": input.idempotencyKey,
            "x-trace-id": input.traceId
          },
          method: "POST",
          signal: AbortSignal.timeout(10_000)
        }
      );
    } catch {
      throw new AccountLifecycleError("identity_management_unavailable", 503);
    }
    const body = await responseJson(response, "identity_management_unavailable");
    return validateIdentityStatusReceipt(body, input);
  }
}
