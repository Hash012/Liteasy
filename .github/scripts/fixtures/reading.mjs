export function readingOutputs(commit, stage) {
  const build = { commit, stage, run:process.env.GITHUB_RUN_ID || "42", attempt:"1",
    platform:stage === "frontend" ? "linux" : "win32", id:"a".repeat(32), digest:"b".repeat(64), sample:"c".repeat(64) };
  const entry = { scenario:"zh-pdf-v1", status:"passed", retry:0, text:"中文1", highlight:"第 1 页：中文1", fontWarning:false, resources:true };
  return { readingBuild:JSON.stringify(build), reading:JSON.stringify({ build, cases:[entry] }) };
}
