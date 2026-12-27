import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@fluentui/react-components";
import { ApplicationThemeProvider, useApplicationColorScheme } from "../../../app/features/theme/ApplicationThemeProvider";
import { notifyAppearancePreference } from "../../../app/features/theme/appearancePreference";
import { WorkspaceCommandBar } from "../../../app/layout/WorkspaceCommandBar";
import { FileStatusBar } from "../../../app/layout/FileStatusBar";
import "../../../app/styles/app.css";

function Fixture() {
  const [maximized, setMaximized] = useState(false);
  const scheme = useApplicationColorScheme();
  const [selected, setSelected] = useState("");
  return <div className="app-frame workspace-frame">
      <WorkspaceCommandBar onOpenAi={location.search.includes("compact") ? () => setSelected("ai-panel") : undefined} onOpenSearch={location.search.includes("search") ? () => setSelected("global-search") : undefined} windowControls={location.search.includes("native") ? {
        customTitleBar: !location.search.includes("mac"), maximized,
        error: location.search.includes("close-error") ? "阅读进度尚未保存" : "",
        minimize: () => setSelected("minimize"),
        toggleMaximize: () => setMaximized((value) => !value), close: () => setSelected("close")
      } : undefined} state={{
        onOpenPageHistory: location.search.includes("compact") ? () => setSelected("history-panel") : undefined,
        title: "Lairmar: Large Language Models with Episodic Memory Control — a long document title that must preserve the command area",
        actions: [
          { id: "search", label: "搜索", icon: "search", priority: 100, onSelect: () => setSelected("搜索") },
          { id: "layout", label: "布局", icon: "layout", priority: 50, children: [{ id: "outline", label: "大纲", checked: true, onSelect: () => setSelected("大纲") }] }
        ],
        overflowActions: [{ id: "settings", label: "设置", icon: "settings", onSelect: () => setSelected("设置") }]
      }} />
      <main style={{ padding: 20, background: "var(--colorNeutralBackground1)", color: "var(--colorNeutralForeground1)" }}>
        <Button onClick={() => notifyAppearancePreference(scheme === "dark" ? "light" : "dark")}>切换测试主题</Button>
        <p>正文仍可选择复制</p>
        <p>{selected}</p>
      </main>
      <FileStatusBar status={{ name: "Lairmar.pdf", path: "/library/Lairmar.pdf", type: "PDF", pageCount: 18, size: 1782579, source: "local", indexState: "indexed", syncState: "synced" }} />
    </div>;
}
createRoot(document.getElementById("root")!).render(<ApplicationThemeProvider><Fixture /></ApplicationThemeProvider>);
