import { expect, test } from "vitest";
import {
  presentArtifactFailure,
  resolveArtifactFailureCode
} from "../app/features/artifacts/artifactFailurePresentation";

test.each([
  "薄读 Agent 结构质量门连续失败：句级证据映射无效。",
  "薄读证据复核未通过：来源不能直接支持该句。",
  "薄读 Agent 数值命题门未通过：指标不一致。",
  "AI 独立理解质量审阅未通过：仍包含经验事实。",
  "薄读成文质量审阅建议定向改写：逻辑链不完整。",
  "薄读来源约束无法满足：外部检索未返回可追溯来源，当前任务禁止 AI 独立理解。"
])("classifies a thin-reading quality rejection as verification rather than generic generation failure", (message) => {
  expect(resolveArtifactFailureCode(message, "thin_reading_validating"))
    .toBe("artifact_verification_failed");
  expect(presentArtifactFailure({
    failedStage: "thin_reading_validating",
    message,
    occurredAt: "2026-08-11T00:00:00.000Z",
    recovery: []
  }).message).toBe("生成结果未通过结构、证据或安全校验，系统未保存该结果。");
});

test("classifies transient model 5xx responses as service failures", () => {
  expect(resolveArtifactFailureCode(
    "模型服务请求失败（cloud_proxy 503）：upstream unavailable",
    "thin_reading_validating"
  )).toBe("service_unavailable");
});

test.each([
  ["HTTP 400 unsupported response_format", "结构化输出方式"],
  ["模型输出达到长度上限", "没有完整生成"],
  ["模型未提供正常完成回执", "模型连接"],
  ["文档校验失败，未保存：引文无法定位", "结构或引用检查"],
  ["timeout", "等待超时"],
  ["disk full", "重试保存"],
  ["长文献分段结果超过 40 页", "减少幻灯片页数"],
  ["长文献分段结果超过 1200 个大纲节点", "减少大纲节点"],
  ["未找到有效正文", "重新解析论文"],
  ["提示词和图片已超过上下文预算", "减少资料"],
  ["context_length exceeded", "减少资料"],
])("explains %s in actionable language", (message, expected) => {
  const view = presentArtifactFailure({ failedStage: "generating_answer", message, occurredAt: "2026-10-15", recovery: [] });
  expect(view.message).toContain(expected);
});

test("diagnostic context retains a bounded redacted cause and exact identity", async () => {
  const { artifactDiagnostic } = await import("../app/features/artifacts/artifactDiagnostic");
  const value = artifactDiagnostic({ id: "original-task", agentRunId: "original-run", type: "research_document", status: "failed", stage: "failed", progress: 0, message: "failed",
    failure: { failedStage: "generating_answer", message: `Bearer abcdef-secret; api_key=private-key; ${"x".repeat(9000)}`, endpoint: "https://user:password@example.test/v1?token=secret", occurredAt: "2026-10-15T01:00:00Z", model: "chosen-model", provider: "chosen-provider", recovery: [] } })!;
  expect(value.context.message.length).toBeLessThanOrEqual(4000);
  expect(value.context.message).toContain("chosen-model");
  expect(value.context.message).toContain("original-run");
  expect(value.context.message).not.toMatch(/abcdef-secret|private-key|password|token=secret/);
});

test.each([
  ["云端已受理该分段，无法重复获取结果。继续解析将重新请求未保存的分段，可能消耗额度。（trace_example）", "可能消耗额度"],
  ["变量解析已中断，原请求结果未知。继续将重新请求未保存的分段，可能消耗额度。", "原请求结果未知"],
  ["第 2/3 段修复后仍未通过校验，尚未保存。原因：不是有效 JSON", "第 2/3 段"],
  ["图节点缺少有效的论文证据，请重试。", "论文证据"],
  ["无法核对原任务状态，未重复提交。请返回原会话检查。", "未重复提交"]
])("keeps actionable recovery information for %s", (message, expected) => {
  const view = presentArtifactFailure({ failedStage: "generating_answer", message: message + " secret-payload", occurredAt: "2026-12-17", recovery: [] });
  expect(view.message).toContain(expected);
  expect(view.message).not.toContain("secret-payload");
});

test("explains an invalid comparison table and keeps its recovery guidance", () => {
  const message = "未能验证文献对比表，已隐藏原始回答。请重新生成。";
  expect(resolveArtifactFailureCode(message, "generating_answer")).toBe("artifact_verification_failed");
  const view = presentArtifactFailure({ failedStage: "generating_answer", message: message + " secret-payload", occurredAt: "2026-12-18", recovery: [] });
  expect(view.code).toBe("artifact_verification_failed");
  expect(view.message).toBe(message);
  expect(view.message).not.toContain("secret-payload");
});
