import { generationCapabilities } from "../ai-workbench/generationCapabilities";
import type { AssistantComposerSuggestion } from "../assistant/assistant.types";
import type { ArtifactType } from "./artifact.types";
import { recognizeGenerationCapability } from "../ai-workbench/generationCapabilities";

const artifactCommands = generationCapabilities.map(({ type, command, detail }) => ({
  artifactType: type, label: command.slice(1), detail
}));

export const artifactSlashSuggestions: AssistantComposerSuggestion[] = artifactCommands.map(({ label, detail }) => ({ id: `command-${label}`, label, detail, insertText: `/${label}`, trigger: "/" }));

/** All text shortcuts resolve a capability; execution belongs to the artifact workflow. */
export function requestedArtifactType(message: string): ArtifactType | null {
  return recognizeGenerationCapability(message);
}
