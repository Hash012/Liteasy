import { requireFreshMfa } from "./identityVerifier.mjs";
import { PlatformAdminError } from "./platformAdminRepository.mjs";

const basePath = "/v1/admin/provider-connections";
const mutations = new Map([
  ["connection_create", ["name", "baseUrl", "apiKey", "purpose"]],
  ["credential_set", ["reference", "expectedRevision", "apiKey"]],
  ["chat_create", ["reference", "origin", "model", "reasoningEffort"]],
  ["chat_reasoning_set", ["id", "expectedRevision", "reasoningEffort"]],
  ["chat_test", ["id", "expectedRevision"]],
  ["chat_enable", ["id", "expectedRevision"]],
  ["chat_disable", ["id", "expectedRevision"]],
  ["chat_delete", ["id", "expectedRevision"]]
]);
const commonFields = ["action", "reason", "idempotencyKey"];

export async function handleProviderAdministration({
  config, request, response, runtime, url, readJsonBody, sendJson, traceId
}) {
  const read = request.method === "GET" && url.pathname === basePath;
  const write = request.method === "POST" && url.pathname === basePath + "/mutate";
  if (!read && !write) return false;

  const identity = await runtime.identityVerifier.verifyAuthorizationHeader(
    request.headers.authorization, "liteasy-admin", config.identity?.adminClientId
  );
  const principal = await runtime.platformAdminRepository.principal(identity);
  if (!principal.roles.includes("platform_admin")) throw new PlatformAdminError("platform_admin_required", 403);

  if (read) {
    const data = runtime.providerCredentials ? await runtime.providerCredentials.list() : {
      available: false, connections: [], chatModels: [], retrieval: { configured: false, revision: 0 }
    };
    sendJson(response, 200, data);
    return true;
  }

  requireFreshMfa(identity, { environment: config.environment });
  if (!runtime.providerCredentials) throw new PlatformAdminError("provider_management_unavailable", 503);
  const body = await readJsonBody(request, 36 * 1024);
  const fields = mutations.get(body?.action);
  if (!fields || Object.keys(body).length !== commonFields.length + fields.length ||
      ![...commonFields, ...fields].every((key) => Object.hasOwn(body, key))) {
    throw new PlatformAdminError("provider_mutation_invalid");
  }
  const { action, ...input } = body;
  sendJson(response, 200, await runtime.providerCredentials.mutate(
    action, { ...input, traceId }, principal.subjectId, runtime.providerTransport
  ));
  return true;
}
