import { accountAuthenticatedFetch } from "../account/accountAuthenticatedFetch";
import { captureAccountSessionRequest } from "../account/accountSessionBinding";
import { loadStoredAccountSession } from "../account/accountSessionStorage";
import type { VisualizationFeedbackAction } from "./VisualizationArtifactHost";
import type { VisualizationArtifactV1 } from "./visualizationArtifact.types";

export async function submitVisualizationFeedback({ artifact, action }: {
  artifact: VisualizationArtifactV1;
  action: VisualizationFeedbackAction;
}) {
  const endpoint = loadStoredAccountSession()?.endpoint;
  if (!endpoint) throw new Error("请登录原账号后再提交反馈。");
  const binding = captureAccountSessionRequest(endpoint);
  binding.assertCurrent();
  const response = await accountAuthenticatedFetch(`${binding.endpoint}/v1/account/visualization/feedback`, {
    method: "POST", redirect: "error",
    headers: { Authorization: `Bearer ${binding.sessionId}`, "Content-Type": "application/json" },
    body: JSON.stringify({ artifactId: artifact.artifactId, action })
  });
  binding.assertCurrent();
  if (!response.ok) throw new Error("请检查账号与图解来源后重试。");
  const receipt = await response.json();
  if (receipt?.artifactId !== artifact.artifactId || !receipt.requestId) throw new Error("未收到图解反馈回执。");
}
