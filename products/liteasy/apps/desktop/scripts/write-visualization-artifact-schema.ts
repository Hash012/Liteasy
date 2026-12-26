import { fileURLToPath } from "node:url";
import { createVisualizationArtifactJsonSchema } from "../src/app/features/visualization/visualizationArtifact.schema";
import { writeSharedSchema } from "./write-shared-schema";

const outputPath = fileURLToPath(new URL(
  "../../../packages/shared/visualizationArtifact.v1.schema.json",
  import.meta.url
));
writeSharedSchema(outputPath, createVisualizationArtifactJsonSchema());
