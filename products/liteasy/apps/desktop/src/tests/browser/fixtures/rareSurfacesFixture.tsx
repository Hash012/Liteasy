import { createRoot } from "react-dom/client";
import { ApplicationThemeProvider } from "../../../app/features/theme/ApplicationThemeProvider";
import { ProfileRecoveryPanel } from "../../../app/features/local-recovery/ProfileRecoveryPanel";
import { createLocalRecoveryService } from "../../../app/features/local-recovery/localRecoveryService";
import { ExtensionViewHost } from "../../../app/features/extensions/ExtensionViews";
import "../../../app/styles/app.css";
import "../../../app/features/theme/appearance.css";

// Only the native transport is substituted. Never open a real profile or touch a backup.
const scopeId = "local:style-test";
const params = new URLSearchParams(location.search);
const service = createLocalRecoveryService(scopeId, () => scopeId, async command => {
  switch (command) {
    case "local_recovery_prepare_restore":
      return { planId: "preview", scopeId, targetPath: "/sample/reader", restored: true,
        fileCount: 12, totalBytes: 1048576, exclusions: ["登录凭据"] };
    case "local_recovery_cancel":
      return;
    case "local_recovery_commit":
      if (params.has("fail")) throw new Error("空间不足，未创建配置副本。");
      return { receiptId: "receipt", scopeId, path: "/sample/reader", restored: true };
    default:
      throw new Error(`Unexpected recovery command: ${command}`);
  }
});

createRoot(document.getElementById("root")!).render(
  <ApplicationThemeProvider>
    {params.has("missing")
      ? <ExtensionViewHost dockId="removed-extension" />
      : <ProfileRecoveryPanel scopeId={scopeId} service={service} />}
  </ApplicationThemeProvider>
);
