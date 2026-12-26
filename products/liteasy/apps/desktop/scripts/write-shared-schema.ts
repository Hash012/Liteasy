import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function writeSharedSchema(file: string, schema: unknown) {
  const contents = JSON.stringify(schema, null, 2) + "\n";
  // Preflight runs the real build in a contributor's working directory.
  if (process.env.LITEASY_CHECK_SHARED_SCHEMAS === "1") {
    if (!existsSync(file) || readFileSync(file, "utf8") !== contents) {
      throw new Error(`共享契约缺失或与生成结果不一致，预检未写入 ${file}。请先核对本地改动。`);
    }
    return;
  }
  writeFileSync(file, contents);
}
