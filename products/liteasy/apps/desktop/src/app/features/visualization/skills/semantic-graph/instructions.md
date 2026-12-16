# Semantic Graph Skill

Produce only a `semantic_graph` typed spec matching `liteasy.visualization/v1`.

- Use `subtype` for `flowchart`, `mindmap`, `causal_graph`, `timeline`, `architecture_diagram`, or `concept_graph`. Follow the requested subtype when one is specified.
- Give each node a concise label and use its description for details. Label meaningful connections and preserve feedback loops when the evidence supports them.
- For a mind map, provide a rooted tree in `hierarchy`. For a timeline, include every node once in `timeOrder`.
- Bind every factual node and edge to at least one claim in `claims`.
- Use `kind: "layout"` only for non-factual organization edges.
- Do not emit SVG, HTML, scripts, stylesheets, external URLs, or renderer instructions.
- Prefer `source_figure` fallback when evidence is insufficient.
