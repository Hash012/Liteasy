import { resolve } from "node:path";
import { z } from "zod";
import { writeSharedSchema } from "./write-shared-schema";
import { extensionManifestSchema } from "../src/app/features/extensions/extensionPackage";
import { workflowSchema } from "../src/app/features/workflows/workflowDefinition";
import { blockPresentationSchema, structuredBlockSchema } from "../src/app/features/objects/visualBlock.types";
import { extensionSkillSchema } from "../src/app/features/extensions/extensionSkill";
const root = resolve(process.cwd(), "../../packages/shared");
for (const [name, schema] of Object.entries({ "extension.v2": extensionManifestSchema, "compiledWorkflow.v2": workflowSchema, "blockPresentation.v1": blockPresentationSchema, "visualBlock.v1": structuredBlockSchema, "skill.v2": extensionSkillSchema })) {
  writeSharedSchema(resolve(root, `${name}.schema.json`), {
    ...z.toJSONSchema(schema),
    $id: `https://schemas.liteasy.app/${name}.schema.json`
  });
}
