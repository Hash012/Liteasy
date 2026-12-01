import { afterEach, expect, test, vi } from "vitest";
import { forumAuthenticatedFetch, ForumEndpointNotTrustedError } from "../app/features/forum/forumAuthenticatedFetch";
import { createForumClient } from "../app/features/forum/forumClient";
import { createThinReadingCommunityRecommendationClient } from "../app/features/thin-reading/thinReadingCommunityRecommendationClient";

const forumOrigin = "https://community.example.test";
const headers = { Authorization: "Bearer synthetic-desktop-session" };

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test.each([
  "https://community.example.test.attacker.invalid",
  "https://community.example.test@attacker.invalid",
  "https://other.example.test",
  "https://community.example.test:444",
  "http://community.example.test",
  "http://127.0.0.1:4040"
])("does not dispatch credentials to an untrusted release endpoint %s", async (destination) => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_FORUM_API_URL", forumOrigin);
  const fetchImpl = vi.fn();
  vi.stubGlobal("fetch", fetchImpl);

  await expect(forumAuthenticatedFetch(`${destination}/v1/test`, { headers }))
    .rejects.toBeInstanceOf(ForumEndpointNotTrustedError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("sends the Bearer only to the configured origin and rejects redirects", async () => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_FORUM_API_URL", `${forumOrigin}/`);
  const fetchImpl = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchImpl);
  const request = new Request(`${forumOrigin}/v1/test`, { headers });

  await forumAuthenticatedFetch(request, { redirect: "follow" });
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(request, { redirect: "error" });
  expect(request.headers.get("Authorization")).toBe(headers.Authorization);
});

test("allows the built-in development endpoint without allowing arbitrary loopback ports", async () => {
  vi.stubEnv("DEV", true);
  vi.stubEnv("VITE_FORUM_API_URL", "");
  const fetchImpl = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchImpl);

  await forumAuthenticatedFetch("http://127.0.0.1:4040/v1/test", { headers });
  await expect(forumAuthenticatedFetch("http://127.0.0.1:4041/v1/test", { headers }))
    .rejects.toBeInstanceOf(ForumEndpointNotTrustedError);
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:4040/v1/test", { headers, redirect: "error" });
});

test("the default forum and thin-reading clients never dispatch a token to a custom endpoint", async () => {
  vi.stubEnv("VITE_FORUM_API_URL", forumOrigin);
  const endpoint = "https://custom.example.test";
  const fetchImpl = vi.fn();
  vi.stubGlobal("fetch", fetchImpl);
  const forum = createForumClient({ apiBaseUrl: endpoint, sessionId: "synthetic-desktop-session" });
  const recommendations = createThinReadingCommunityRecommendationClient({ endpoint, sessionId: "synthetic-desktop-session" });

  await expect(forum.createDraftHandoff({ visibility: "private", targets: [{ kind: "source_passage",
    anchorHash: "sha256:source", excerpt: "Excerpt", literature: { literatureId: "lit-1" }, rects: [] }] }))
    .rejects.toBeInstanceOf(ForumEndpointNotTrustedError);
  await expect(forum.applyAnnotationPublications([{
    annotationId: "local-1", operation: "retract", queueKey: "paper-1:local-1", remoteAnnotationId: "remote-1",
    revision: 2, updatedAt: "2026-08-09T00:00:00.000Z"
  }])).resolves.toMatchObject({ results: [{ code: "forum_endpoint_not_trusted", notApplied: true, state: "failed" }] });
  await expect(recommendations({ kind: "whole_paper", literatureId: "lit-1" }))
    .rejects.toBeInstanceOf(ForumEndpointNotTrustedError);
  expect(fetchImpl).not.toHaveBeenCalled();
});
