const revokedAudiences = Object.freeze(["intuecho-web", "liteasy-admin", "liteasy-desktop", "liteasy-mobile"]);

export class IdentityManagementError extends Error {
  constructor(code, status = 503) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function json(response, code) {
  if (!response.ok) throw new IdentityManagementError(code);
  try {
    return await response.json();
  } catch {
    throw new IdentityManagementError(code);
  }
}

function directoryAccount(user) {
  if (typeof user?.id !== "string" || typeof user.enabled !== "boolean") {
    throw new IdentityManagementError("keycloak_admin_invalid_response");
  }
  const name = [user.lastName, user.firstName]
    .map((part) => typeof part === "string" ? part.trim() : "")
    .filter(Boolean)
    .join(" ");
  const values = user.attributes?.nickname;
  const nickname = Array.isArray(values) && typeof values[0] === "string" ? values[0].trim() : "";
  return {
    subjectId: user.id,
    email: typeof user.email === "string" && user.email.trim() ? user.email : null,
    emailVerified: user.emailVerified === true,
    nickname: name || nickname || null,
    enabled: user.enabled,
    ...(Number.isSafeInteger(user.createdTimestamp) && user.createdTimestamp > 0 && user.createdTimestamp < 253402300800000
      ? { createdAt: new Date(user.createdTimestamp).toISOString() } : {})
  };
}

export class KeycloakClient {
  constructor(config, { fetchImpl = fetch } = {}) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async #adminToken() {
    const authorization = Buffer.from(
      `${this.config.clientId}:${this.config.clientSecret}`,
      "utf8"
    ).toString("base64");
    let response;
    try {
      response = await this.fetchImpl(this.config.tokenUrl, {
        body: new URLSearchParams({ grant_type: "client_credentials" }),
        headers: {
          authorization: `Basic ${authorization}`,
          "content-type": "application/x-www-form-urlencoded"
        },
        method: "POST",
        signal: AbortSignal.timeout(5_000)
      });
    } catch {
      throw new IdentityManagementError("keycloak_admin_unavailable");
    }
    const body = await json(response, "keycloak_admin_unavailable");
    if (typeof body.access_token !== "string" || !body.access_token) {
      throw new IdentityManagementError("keycloak_admin_invalid_response");
    }
    return body.access_token;
  }

  async #request(path, { body, expected = [200, 204], method = "GET", token } = {}) {
    let response;
    try {
      response = await this.fetchImpl(`${this.config.apiUrl}${path}`, {
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" })
        },
        method,
        signal: AbortSignal.timeout(8_000)
      });
    } catch {
      throw new IdentityManagementError("keycloak_admin_unavailable");
    }
    if (!expected.includes(response.status)) {
      throw new IdentityManagementError("keycloak_admin_operation_failed");
    }
    return response;
  }

  async verifyReadiness() {
    const token = await this.#adminToken();
    await this.#request("", { token });
    return { adminApi: true };
  }

  async countAccounts() {
    const token = await this.#adminToken();
    const count = await json(await this.#request("/users/count", { token }), "keycloak_admin_invalid_response");
    if (!Number.isSafeInteger(count) || count < 0) throw new IdentityManagementError("keycloak_admin_invalid_response");
    return count;
  }

  async listAccounts({ email, exact, first, max }) {
    const token = await this.#adminToken();
    const params = new URLSearchParams({ first: String(first), max: String(max), briefRepresentation: "false" });
    if (email) {
      params.set("email", email);
      params.set("exact", String(exact));
    }
    const users = await json(await this.#request(`/users?${params}`, { token }), "keycloak_admin_invalid_response");
    if (!Array.isArray(users)) throw new IdentityManagementError("keycloak_admin_invalid_response");
    return users.map(directoryAccount);
  }

  async defaultNoticeRegistrationEvents({ from, to, first, max }) {
    const token = await this.#adminToken();
    const params = new URLSearchParams({ dateFrom: String(from), dateTo: String(to), first: String(first), max: String(max) });
    params.append("type", "REGISTER");
    params.append("type", "VERIFY_EMAIL");
    const rows = await json(await this.#request(`/events?${params}`, { token }), "keycloak_admin_invalid_response");
    if (!Array.isArray(rows) || rows.length > max || rows.some((row) =>
      !["REGISTER", "VERIFY_EMAIL"].includes(row?.type) || row.error ||
      typeof row.userId !== "string" || !/^[A-Za-z0-9._:-]{1,300}$/.test(row.userId))) {
      throw new IdentityManagementError("keycloak_admin_invalid_response");
    }
    return rows.map((row) => row.userId);
  }

  async defaultNoticeEmailVerification() {
    const token = await this.#adminToken();
    const realm = await json(await this.#request("", { token }), "keycloak_admin_invalid_response");
    if (typeof realm.verifyEmail !== "boolean") throw new IdentityManagementError("keycloak_admin_invalid_response");
    return realm.verifyEmail;
  }

  async getAccount(subjectId) {
    const token = await this.#adminToken();
    const result = await this.#request(`/users/${encodeURIComponent(subjectId)}`, { expected: [200, 404], token });
    if (result.status === 404) return null;
    const user = await json(result, "keycloak_admin_invalid_response");
    if (user?.serviceAccountClientId) return null;
    const account = directoryAccount(user);
    if (account.subjectId !== subjectId) throw new IdentityManagementError("keycloak_admin_invalid_response");
    return account;
  }

  async setStatus(subjectId, status) {
    const token = await this.#adminToken();
    const path = `/users/${encodeURIComponent(subjectId)}`;
    const existing = await this.#request(path, { expected: [200, 404], token });
    if (status === "deleted") {
      if (existing.status !== 404) {
        await this.#request(`${path}/logout`, { method: "POST", token });
        await this.#request(path, { method: "DELETE", token });
      }
      const confirmation = await this.#request(path, { expected: [404], token });
      if (confirmation.status !== 404) throw new IdentityManagementError("keycloak_delete_unconfirmed");
      return {
        allSessionsRevoked: true,
        revokedAudiences,
        status,
        subjectId,
        updatedAt: new Date().toISOString()
      };
    }
    if (existing.status === 404) throw new IdentityManagementError("identity_subject_not_found", 404);
    await this.#request(path, { body: { enabled: status === "active" }, method: "PUT", token });
    if (status === "disabled") {
      await this.#request(`${path}/logout`, { method: "POST", token });
    }
    const confirmation = await this.#request(path, { token });
    const user = await json(confirmation, "keycloak_admin_invalid_response");
    if (user.id !== subjectId || user.enabled !== (status === "active")) {
      throw new IdentityManagementError("keycloak_status_unconfirmed");
    }
    return {
      allSessionsRevoked: status === "disabled",
      revokedAudiences: status === "disabled" ? revokedAudiences : [],
      status,
      subjectId,
      updatedAt: new Date().toISOString()
    };
  }
}
