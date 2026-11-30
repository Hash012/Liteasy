export type ModelExecutionSource = "cloud_proxy" | "direct_api";

export type ModelExecutionTrace = {
  backend: "dev_cloud" | "http_service" | "direct_api";
  endpoint: string;
  mode: "live" | "unknown";
  provider: string;
  source: ModelExecutionSource;
};

export function formatModelExecutionLabel(trace: ModelExecutionTrace) {
  if (trace.source === "direct_api") return `自备 API → ${trace.provider}`;
  return "云端模型";
}
