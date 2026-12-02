import { useId, useState } from "react";
import { useUiTranslation } from "../../shared/i18n/useUiTranslation";
import { Switch } from "@fluentui/react-components";
import type { AccountSession } from "../account/account.types";
import { aiDiagnosticsEnabled, setAiDiagnosticsEnabled } from "./aiDiagnostics";

export function AiDiagnosticsPreference({ session }: { session: AccountSession }) {
  const { t } = useUiTranslation();
  const descriptionId = useId();
  const [enabled, setEnabled] = useState(() => aiDiagnosticsEnabled(session));
  return <div>
    <Switch checked={enabled} label={t("settings.aiDiagnostics.label")} aria-describedby={descriptionId}
      onChange={(_, data) => setEnabled(setAiDiagnosticsEnabled(session, data.checked))} />
    <p id={descriptionId}>{t("settings.aiDiagnostics.description")}</p>
  </div>;
}
