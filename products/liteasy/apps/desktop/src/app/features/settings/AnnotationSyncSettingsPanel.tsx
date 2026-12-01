import { Field, Input } from "@fluentui/react-components";
import type { SettingsState, UpdateSettingCommand } from "./settings.types";

export function AnnotationSyncSettingsPanel({ settings, onUpdateSetting }: {
  settings?: Partial<SettingsState>;
  onUpdateSetting?: (command: UpdateSettingCommand) => void;
}) {
  return <Field label="Intuecho 同步端点" hint="登录后的同步只使用受信任的论坛地址。留空可恢复默认地址。">
    <Input aria-label="Intuecho 同步端点" type="url" placeholder="https://intuecho.example.com"
      value={settings?.["thin_reading.intuecho_endpoint"] ?? ""}
      onChange={(_, data) => onUpdateSetting?.({ intent: "update_setting", target: "thin_reading.intuecho_endpoint", value: data.value.trim() })} />
  </Field>;
}
