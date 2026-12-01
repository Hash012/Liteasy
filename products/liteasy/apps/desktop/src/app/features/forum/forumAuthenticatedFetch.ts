import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";

const developmentForumOrigin = "http://127.0.0.1:4040";
const loopbackHostnames = new Set(["127.0.0.1", "localhost", "[::1]"]);

export class ForumEndpointNotTrustedError extends Error {
  constructor() {
    super("该论坛地址不在 Liteasy 登录信任范围内，未发送请求。请在设置中恢复官方论坛地址。");
  }
}

function trustedOrigin(input?: string) {
  if (!input) return undefined;
  try {
    const url = new URL(input);
    if (url.username || url.password) return undefined;
    if (url.protocol === "https:" || (import.meta.env.DEV && url.protocol === "http:" && loopbackHostnames.has(url.hostname))) {
      return url.origin;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export const forumAuthenticatedFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (!headers.has("Authorization")) return accountAuthenticatedFetch(input, init);

  const origin = trustedOrigin(input instanceof Request ? input.url : String(input));
  const configuredOrigin = trustedOrigin(import.meta.env.VITE_FORUM_API_URL);
  if (!origin || (origin !== configuredOrigin && !(import.meta.env.DEV && !configuredOrigin && origin === developmentForumOrigin))) {
    throw new ForumEndpointNotTrustedError();
  }
  return accountAuthenticatedFetch(input, { ...init, redirect: "error" });
};
