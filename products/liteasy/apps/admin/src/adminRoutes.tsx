import type { ReactElement } from "react";
import { BrainCircuitRegular, ClipboardTaskListLtrRegular, CommentMultipleRegular, DatabaseRegular, DataUsageSettingsRegular, PulseRegular, GaugeRegular, KeyRegular, MailRegular, PeopleTeamRegular, ShieldLockRegular } from "@fluentui/react-icons";

export type AdminView = "diagnostics" | "accounts" | "audit" | "feedback" | "forum" | "models" | "retrieval" | "notices" | "organizations" | "overview" | "quotas" | "support" | "visualization";
export const navigation: Array<{ icon: ReactElement; id: AdminView; label: string; group?: string; role?: string }> = [
  { icon: <ShieldLockRegular />, id: "overview", label: "概览" },
  { icon: <PeopleTeamRegular />, id: "accounts", label: "账号与角色", group: "账号与资源" },
  { icon: <DatabaseRegular />, id: "organizations", label: "组织治理", group: "账号与资源" },
  { icon: <GaugeRegular />, id: "quotas", label: "配额", group: "账号与资源" },
  { icon: <KeyRegular />, id: "support", label: "PDF 支持授权", group: "账号与资源" },
  { icon: <MailRegular />, id: "notices", label: "通知管理", group: "内容与运营", role: "notification_publisher" },
  { icon: <CommentMultipleRegular />, id: "feedback", label: "反馈处理", group: "内容与运营", role: "feedback_operator" },
  { icon: <BrainCircuitRegular />, id: "models", label: "AI 服务商与模型", group: "运行与审计" },
  { icon: <DatabaseRegular />, id: "retrieval", label: "文献检索", group: "运行与审计" },
  { icon: <DataUsageSettingsRegular />, id: "visualization", label: "可视化管理", group: "运行与审计" },
  { icon: <PulseRegular />, id: "diagnostics", label: "运行诊断", group: "运行与审计" },
  { icon: <ClipboardTaskListLtrRegular />, id: "audit", label: "审计", group: "运行与审计" },
  { icon: <CommentMultipleRegular />, id: "forum", label: "论坛治理", group: "内容与运营" }
];


export function canOpenView(view: AdminView, roles: readonly string[]) {
  const role = navigation.find((item) => item.id === view)?.role;
  return view === "overview" || roles.includes("platform_admin") || Boolean(role && roles.includes(role));
}

export function routeFromHash(hash: string) {
  const id = hash.slice(1).split("/")[0];
  return navigation.find((item) => item.id === id)?.id;
}
