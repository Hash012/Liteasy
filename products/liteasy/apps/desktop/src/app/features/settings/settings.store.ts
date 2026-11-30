import { createQuickAskPresetSettings, type QuickAskPresetRepository } from "./quickAskPresetSettings";
import { isUiLanguagePreference, type UiLanguagePreference } from "../../shared/i18n/localePolicy";
import { readUiLanguagePreference, notifyUiLanguagePreference, persistUiLanguagePreference } from "./uiLanguagePreference";
import { languageFontKeys, normalizeLanguageFont } from "./typography";
import { getRecoveryRuntime } from "../local-recovery/runtimeProfile";
import { defaultAgentContextLimit, findAgentContextLimitOption } from "../context/modelContextBudget";
import { defaultReadingFontFamily, normalizeReadingFontFamily } from "./readingFonts";
import type { SettingsState, UpdateSettingCommand } from "./settings.types";
import { normalizeDisplayScale, normalizePdfPreviewScale, normalizeViewFontSize } from "./viewSettings";
import { isRecommendationStyle, normalizeRecommendationStyle } from "../recommendations/recommendationStyle";
import { typographyChangeEvent, isAppearancePreference, normalizeAppearancePreference, notifyAppearancePreference, viewSettingsStorageKey } from "../theme/appearancePreference";

import { generationPromptKey, generationPromptLimit, generationPromptTasks, type GenerationPromptSettingKey } from "../ai-prompts/generationPrompts";
import { defaultSelectionLookupSettings, type SelectionLookupSettingKey, type SelectionLookupSettings } from "../selection-lookup/selectionLookup.types";
import { validateLookupEndpoint } from "../selection-lookup/selectionLookupTransport";

const lookupSettingsStorageKey = "liteasy.selection-lookup.v1";
function validateLookupSetting(key: SelectionLookupSettingKey, value: unknown) {
  if (key === "lookup.auto_query") return typeof value === "boolean";
  if (key === "lookup.dictionary_service") return ["bing", "youdao", "free-dictionary"].includes(String(value));
  if (key === "lookup.translation_service") return ["ai", "libretranslate"].includes(String(value));
  if (key === "lookup.libretranslate_endpoint") {
    try { validateLookupEndpoint(String(value)); return true; } catch { return false; }
  }
  return typeof value === "string" && (key === "lookup.source_language" ? ["auto", "en", "zh", "ja", "de", "fr", "es", "ru"] : ["en", "zh", "ja", "de", "fr", "es", "ru"]).includes(value);
}
function loadLookupSettings(): SelectionLookupSettings {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(globalThis.localStorage?.getItem(lookupSettingsStorageKey) ?? "{}"); } catch { /* Use defaults. */ }
  return Object.fromEntries(Object.entries(defaultSelectionLookupSettings).map(([key, value]) => [key, validateLookupSetting(key as SelectionLookupSettingKey, saved?.[key]) ? saved[key] : value])) as SelectionLookupSettings;
}

const generationPromptsStorageKey = "liteasy.generation-prompts.v1";
function loadGenerationPrompts() {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(globalThis.localStorage?.getItem(generationPromptsStorageKey) ?? "{}") ?? {}; } catch { /* Use built-in defaults. */ }
  return Object.fromEntries(Object.entries(generationPromptTasks).map(([task, item]) => {
    const key = generationPromptKey(task as keyof typeof generationPromptTasks);
    return [key, typeof saved[key] === "string" ? (task === "selection_explanation" ? saved[key] : saved[key].slice(0, generationPromptLimit)) : item.prompt];
  }));
}

const modelSettingsStorageKey = "liteasy.model-connection.v1";
const recommendationSettingsStorageKey = "liteasy.recommendation-settings.v1";
const modelSettingKeys = ["import.processing_policy","assistant.context_window","thin_reading.mode", "papers.metadata_provider", "papers.metadata_endpoint", "papers.mineru_mode", "papers.mineru_endpoint", "models.connection_mode", "models.direct_provider", "models.direct_endpoint", "models.direct_model", "models.direct_protocol", "models.direct_output_format"] as const;

function loadPersistedModelSettings(): Partial<SettingsState> {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(modelSettingsStorageKey) ?? "{}");
    return Object.fromEntries(modelSettingKeys.filter((key) => typeof parsed?.[key] === "string").map((key) => [key, parsed[key]]));
  } catch { return {}; }
}

function loadLocalSetting(key: string) {
  try { return JSON.parse(globalThis.localStorage?.getItem("liteasy.local-literature.v1") ?? "{}")[key] === true; } catch { return false; }
}
function loadRecommendationStyle() {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(recommendationSettingsStorageKey) ?? "{}");
    return normalizeRecommendationStyle(parsed?.["network.recommendation.style"]);
  } catch {
    return "balanced" as const;
  }
}

type DesktopRuntimeEnv = {
  VITE_FORUM_API_URL?: string;
  VITE_LITEASY_CLOUD_URL?: string;
  VITE_LITEASY_MODEL_PROVIDER?: string;
};

function releaseEndpoint(value: string | undefined, fallback: string) {
  if (!value?.trim()) return fallback;
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("desktop_runtime_endpoint_invalid");
  }
  const loopback = parsed.protocol === "http:" &&
    new Set(["127.0.0.1", "[::1]", "localhost"]).has(parsed.hostname);
  if (
    (!loopback && parsed.protocol !== "https:") || parsed.username || parsed.password ||
    parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")
  ) {
    throw new Error("desktop_runtime_endpoint_invalid");
  }
  return parsed.toString().replace(/\/$/, "");
}

function loadPersistedViewSettings(): Partial<SettingsState> {
  try {
    const value = globalThis.localStorage?.getItem(viewSettingsStorageKey);
    if (!value) return {};
    const parsed = JSON.parse(value) as Partial<SettingsState>;
    return Object.fromEntries(Object.entries({
      "view.close_empty_panels": parsed["view.close_empty_panels"] !== false,
      "view.markdown_mode": parsed["view.markdown_mode"] === "manual" ? "manual" : "live",
      "view.markdown_autosave": parsed["view.markdown_autosave"] !== false,
      "view.list_density": parsed["view.list_density"] === "compact" ? "compact" : "comfortable",
      "view.language": readUiLanguagePreference(),
      "view.theme": normalizeAppearancePreference(parsed["view.theme"]),
      "view.font_family": typeof parsed["view.font_family"] === "string" ? parsed["view.font_family"] : undefined,
      "view.reader_font_family": normalizeReadingFontFamily(parsed["view.reader_font_family"]),
      ...Object.fromEntries(languageFontKeys.map((key) => [key, normalizeLanguageFont(parsed[key])])),
      "view.font_size": normalizeViewFontSize(parsed["view.font_size"]),
      "view.display_scale": normalizeDisplayScale(parsed["view.display_scale"]),
      "view.pdf_background": ["paper", "warm", "mint", "night", "custom"].includes(String(parsed["view.pdf_background"]))
        ? parsed["view.pdf_background"]
        : undefined,
      "view.pdf_preview_scale": normalizePdfPreviewScale(parsed["view.pdf_preview_scale"]),
      "view.pdf_preserve_images": parsed["view.pdf_preserve_images"] !== false,
      "view.pdf_custom_background": typeof parsed["view.pdf_custom_background"] === "string"
        ? parsed["view.pdf_custom_background"]
        : undefined
    }).filter(([, setting]) => setting !== undefined));
  } catch {
    return {};
  }
}

function persistViewSettings(state: SettingsState) {
  try {
    globalThis.localStorage?.setItem(
      viewSettingsStorageKey,
      JSON.stringify({
        "view.close_empty_panels": state["view.close_empty_panels"] !== false,
        "view.markdown_mode": state["view.markdown_mode"] ?? "live",
        "view.markdown_autosave": state["view.markdown_autosave"] !== false,
        "view.list_density": state["view.list_density"] ?? "comfortable",
        "view.language": state["view.language"] ?? readUiLanguagePreference(),
        "view.theme": state["view.theme"],
        "view.font_family": state["view.font_family"],
        "view.reader_font_family": state["view.reader_font_family"],
        ...Object.fromEntries(languageFontKeys.map((key) => [key, state[key] ?? ""])),
        "view.font_size": state["view.font_size"],
        "view.display_scale": state["view.display_scale"],
        "view.pdf_preview_scale": state["view.pdf_preview_scale"],
        "view.pdf_preserve_images": state["view.pdf_preserve_images"],
        "view.pdf_background": state["view.pdf_background"],
        "view.pdf_custom_background": state["view.pdf_custom_background"]
      })
    );
  } catch {
    // 隐私模式或宿主禁用 storage 时，设置仍在当前会话生效。
  }
}

export function createSettingsStore(runtimeEnv: DesktopRuntimeEnv = import.meta.env) {
  const cloudEndpoint = releaseEndpoint(runtimeEnv.VITE_LITEASY_CLOUD_URL, import.meta.env.DEV ? "http://127.0.0.1:8787" : "");
  const forumEndpoint = releaseEndpoint(runtimeEnv.VITE_FORUM_API_URL, "");
  const state: SettingsState & Record<(typeof languageFontKeys)[number], string> & SelectionLookupSettings & Record<GenerationPromptSettingKey, string> & Record<"ai.quickAsk.presets" | "ai.quickAsk.lastPresetId", string> & { "view.language": UiLanguagePreference; "view.list_density": "comfortable" | "compact"; "assistant.context_window": string; "view.close_empty_panels": boolean; "view.markdown_mode": "live" | "manual"; "view.markdown_autosave": boolean } = {
    ...loadGenerationPrompts() as Record<GenerationPromptSettingKey, string>,
    ...loadLookupSettings(),
    "ai.quickAsk.presets": "",
    "ai.quickAsk.lastPresetId": "explain",
    "thin_reading.mode": "fast",
    "papers.metadata_provider": "crossref",
    "papers.metadata_endpoint": "https://api.crossref.org",
    "papers.mineru_mode": "local",
    "papers.mineru_endpoint": "https://mineru.net",
    "network.recommendation.enabled": !getRecoveryRuntime(),
    "network.recommendation.sort_mode": "relevance",
    "network.recommendation.style": loadRecommendationStyle(),
    "assistant.public_audit.enabled": false,
    "profile.enabled": false,
    "papers.local_mode": loadLocalSetting("papers.local_mode"),
    "profile.local_enabled": loadLocalSetting("profile.local_enabled"),
    "assistant.default_output_mode": "mindmap",
    "assistant.language": "zh-CN",
    "assistant.context_window": String(defaultAgentContextLimit),
    "import.processing_policy": "on-open",
    "import.ocr_language": "eng",
    "thin_reading.intuecho_endpoint": forumEndpoint,
    "models.default_provider": runtimeEnv.VITE_LITEASY_MODEL_PROVIDER === "deepseek"
      ? "deepseek"
      : "openai",
    "models.cloud_proxy_endpoint": cloudEndpoint,
    "models.control_plane_endpoint": cloudEndpoint,
    "models.connection_mode": "cloud",
    "models.direct_provider": "openai",
    "models.direct_endpoint": "https://api.openai.com/v1",
    "models.direct_model": "gpt-5-mini",
    "models.direct_protocol": "openai",
    "models.direct_output_format": "json_schema",
    ...loadPersistedModelSettings(),
    "view.close_empty_panels": true,
    "view.markdown_mode": "live",
    "view.markdown_autosave": true,
    "view.list_density": "comfortable",
    "view.language": readUiLanguagePreference(),
    "view.theme": "system",
    "view.font_family": '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", sans-serif',
    "view.reader_font_family": defaultReadingFontFamily,
    "view.font_family_zh": "",
    "view.font_family_en": "",
    "view.reader_font_family_zh": "",
    "view.reader_font_family_en": "",
    "view.font_size": "14",
    "view.display_scale": "100",
    "view.pdf_background": "paper",
    "view.pdf_preview_scale": "150",
    "view.pdf_preserve_images": true,
    "view.pdf_custom_background": "#ffffff",
    ...loadPersistedViewSettings()
  };

  state["assistant.context_window"] = String(findAgentContextLimitOption(state["assistant.context_window"]) ?? defaultAgentContextLimit);

  let quickAskScope: QuickAskPresetRepository | undefined;
  return {
    quickAsk(scopeId: string, active: () => boolean = () => true) {
      const repository = createQuickAskPresetSettings(scopeId, active);
      quickAskScope = repository;
      return repository;
    },
    apply(command: UpdateSettingCommand) {
      if (command.target.startsWith("ai.quickAsk.")) throw new Error("请通过快捷指令管理器按账号和版本保存设置。");
      if (command.target === "view.language" && !isUiLanguagePreference(command.value)) throw new Error("invalid_ui_language");
      if (command.target === "view.markdown_mode" && !["live", "manual"].includes(String(command.value))) throw new Error("invalid_markdown_mode");
      if (command.target === "view.markdown_autosave" && typeof command.value !== "boolean") throw new Error("invalid_markdown_autosave");
      if (command.target === "view.close_empty_panels" && typeof command.value !== "boolean") throw new Error("invalid_empty_panel_preference");
      if (command.target.startsWith("lookup.") && !validateLookupSetting(command.target as SelectionLookupSettingKey, command.value)) {
        throw new Error("查词与翻译设置无效，请检查查询服务、语言和地址。");
      }
      if (command.target.startsWith("ai.prompts.") && (typeof command.value !== "string" || command.value.length > generationPromptLimit)) {
        throw new Error("系统提示词最多 4,000 字符。");
      }
      if (command.target === "assistant.context_window" && findAgentContextLimitOption(command.value) === undefined) {
        throw new Error("请选择预设的 Agent 上下文上限。");
      }
      if (command.target === "import.processing_policy" && !["on-open", "on-import", "manual"].includes(String(command.value))) throw new Error("请选择有效的后台解析时机。");
      if (command.target === "view.list_density" && !["compact", "comfortable"].includes(String(command.value))) throw new Error("invalid_list_density");
      if (command.target === "view.theme" && !isAppearancePreference(command.value)) {
        throw new Error("invalid_appearance_preference");
      }
      if (command.target === "network.recommendation.style" && !isRecommendationStyle(command.value)) {
        throw new Error("invalid_recommendation_style");
      }
      state[command.target] = ((languageFontKeys as readonly string[]).includes(command.target)
        ? normalizeLanguageFont(command.value)
        : command.target === "view.reader_font_family"
        ? normalizeReadingFontFamily(command.value)
        : command.target === "view.display_scale"
        ? normalizeDisplayScale(command.value)
        : command.target === "view.pdf_preview_scale"
        ? normalizePdfPreviewScale(command.value)
        : command.target === "view.font_size"
          ? normalizeViewFontSize(command.value)
          : command.value) as never;
      if (command.target.startsWith("ai.prompts.")) {
        try { globalThis.localStorage?.setItem(generationPromptsStorageKey, JSON.stringify(Object.fromEntries(Object.keys(generationPromptTasks).map((task) => {
          const key = generationPromptKey(task as keyof typeof generationPromptTasks);
          return [key, state[key]];
        })))); } catch { /* The preference remains active in this session. */ }
      }
      if (command.target.startsWith("lookup.")) {
        try { globalThis.localStorage?.setItem(lookupSettingsStorageKey, JSON.stringify(Object.fromEntries(Object.keys(defaultSelectionLookupSettings).map((key) => [key, state[key as SelectionLookupSettingKey]])))); }
        catch { /* Keep the preference active in this session. */ }
      }
      if (command.target.startsWith("view.")) {
        if (command.target === "view.language") {
          // Changing the UI language must not rewrite unknown/newer view preferences.
          persistUiLanguagePreference(state["view.language"]);
          notifyUiLanguagePreference(state["view.language"]);
        } else {
          // Do not overwrite a language choice made by another settings instance.
          state["view.language"] = readUiLanguagePreference();
          persistViewSettings(state);
        }
      }
      if (command.target.includes("font_family")) {
        globalThis.dispatchEvent?.(new CustomEvent(typographyChangeEvent, { detail: { ...state } }));
      }
      if (command.target === "view.theme") {
        notifyAppearancePreference(state["view.theme"]);
      }
      if (command.target === "papers.local_mode" || command.target === "profile.local_enabled") {
        try { localStorage.setItem("liteasy.local-literature.v1", JSON.stringify({ "papers.local_mode": state["papers.local_mode"], "profile.local_enabled": state["profile.local_enabled"] })); } catch { /* Keep this session usable. */ }
      }
      if (command.target === "network.recommendation.style") {
        try {
          globalThis.localStorage?.setItem(recommendationSettingsStorageKey, JSON.stringify({
            "network.recommendation.style": state["network.recommendation.style"]
          }));
        } catch { /* The preference remains active for this session when storage is unavailable. */ }
      }
      if (modelSettingKeys.includes(command.target as typeof modelSettingKeys[number])) {
        try {
          globalThis.localStorage?.setItem(modelSettingsStorageKey, JSON.stringify(Object.fromEntries(modelSettingKeys.map((key) => [key, state[key]]))));
        } catch { /* Settings remain active for this session when storage is unavailable. */ }
      }
      return state[command.target]!;
    },
    getState() {
      if (quickAskScope) {
        try {
          const snapshot = quickAskScope.read();
          state["ai.quickAsk.presets"] = JSON.stringify(snapshot);
          state["ai.quickAsk.lastPresetId"] = snapshot.lastPresetId;
        } catch {
          state["ai.quickAsk.presets"] = ""; state["ai.quickAsk.lastPresetId"] = "explain";
        }
      }
      state["view.language"] = readUiLanguagePreference();
      return state;
    }
  };
}

export type { DesktopRuntimeEnv };
