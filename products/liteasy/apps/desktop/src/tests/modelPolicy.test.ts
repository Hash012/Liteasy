import {
  getDefaultModelForProvider,
  getModelPolicyFromSettings
} from "../app/features/models/modelPolicy";
import { createSettingsStore } from "../app/features/settings/settings.store";

test("selects the DeepSeek flash model for the DeepSeek provider", () => {
  expect(getDefaultModelForProvider("deepseek")).toBe("deepseek-v4-flash");
});

test("allows the opaque cloud model instead of the provider's model id", () => {
  const settings = {
    ...createSettingsStore().getState(),
    "models.default_provider": "deepseek"
  };

  expect(getModelPolicyFromSettings(settings)).toEqual({
    allowedModels: ["liteasy-cloud"],
    allowedProviders: ["deepseek"]
  });
});
