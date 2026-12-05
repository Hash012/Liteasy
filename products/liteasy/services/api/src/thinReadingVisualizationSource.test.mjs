import assert from "node:assert/strict";
import test from "node:test";
import { resolveSubmittedVisualizationSource, resolveThinReadingVisualizationSource } from "./thinReadingVisualizationSource.mjs";

const contentHash = "a".repeat(64);

function thinReadingArtifact(overrides = {}) {
  const node = {
    childIds: [],
    createdAt: "2026-08-10T00:00:00.000Z",
    depth: 0,
    evidence: {
      externalKnowledge: [],
      paperEvidence: ["evidence-1"],
      paperEvidenceSpans: [{
        confidence: 0.9,
        id: "evidence-1",
        page: 2,
        paperId: "document-1",
        quote: "Self-attention replaces recurrence."
      }]
    },
    id: "node-1",
    omittedSections: [],
    recommendationScope: { kind: "whole_paper" },
    recommendations: [],
    source: { kind: "root_overview" },
    summary: "A bounded summary.",
    title: "Overview",
    visualizationDecision: {
      intent: {
        candidateModalities: ["semantic_graph"],
        evidenceIds: ["evidence-1"],
        expectedLearningGain: "high",
        nodeId: "node-1",
        purpose: "explain_structure",
        requestedBy: "automatic"
      },
      status: "accepted"
    },
    visualizations: [],
    withinPaperClosure: true,
    ...overrides.node
  };
  const document = {
    activeNodeId: "node-1",
    annotationSettings: { autoPublic: false },
    annotations: [],
    artifactId: "artifact-1",
    nodes: { "node-1": node },
    paperIds: ["document-1"],
    pendingPublicAnnotationIds: [],
    rootNodeId: "node-1",
    targetLanguage: "zh-CN",
    title: "Paper",
    version: "liteasy.thin-reading/v2",
    ...overrides.document
  };
  return {
    agent: { runId: "run-1", status: "completed" },
    answer: "summary",
    artifactId: "artifact-1",
    artifactType: "thin_reading",
    citations: [],
    createdAt: "2026-08-10T00:00:00.000Z",
    papers: [{ id: "document-1", title: "Paper" }],
    thinReadingDocument: document,
    title: "Paper",
    version: "liteasy.agent-artifact/v1",
    ...overrides.artifact
  };
}

function dependencies(artifact, options = {}) {
  const calls = [];
  return {
    calls,
    value: {
      agentArtifactRepository: {
        async get(subjectId, artifactId) {
          calls.push(["artifact", subjectId, artifactId]);
          return { artifact, revision: options.revision ?? 3 };
        }
      },
      pool: {
        async query(sql, values) {
          calls.push(["query", sql, values]);
          if (sql.includes("FROM library_entries entry")) {
            return { rows: options.paperRows ?? [{
              content_hash: contentHash,
              document_id: "document-1",
              scope_id: "user-1",
              scope_type: "user"
            }] };
          }
          if (sql.includes("FROM external_retrieval_cache")) {
            return { rows: options.metadataRows ?? [] };
          }
          if (sql.includes("FROM external_retrieval_pdf_grants")) {
            return { rows: options.grantRows ?? [] };
          }
          return { rows: [] };
        }
      }
    }
  };
}

test("resolves only current subject-authorized paper evidence and hashes its revision", async () => {
  const harness = dependencies(thinReadingArtifact());
  const result = await resolveThinReadingVisualizationSource({
    artifactId: "artifact-1",
    nodeId: "node-1",
    subjectId: "user-1"
  }, harness.value);

  assert.equal(result.artifactRevision, 3);
  assert.deepEqual(result.documents, [{
    documentId: "document-1",
    isPrimary: true,
    scopeId: "user-1",
    scopeType: "user",
    sourceIdentityHash: contentHash
  }]);
  assert.deepEqual(result.evidence, [{
    id: "evidence-1",
    kind: "paper",
    page: 2,
    paperId: "document-1",
    quote: "Self-attention replaces recurrence.",
    sourceIdentityHash: contentHash
  }]);
  assert.match(result.intentHash, /^[a-f0-9]{64}$/);
  assert.equal(result.locale, "zh-CN");
  assert.deepEqual(harness.calls[0], ["artifact", "user-1", "artifact-1"]);
});

test("rejects v1, omitted, mismatched, and unbound thin-reading requests", async (t) => {
  const cases = [
    ["v1", thinReadingArtifact({ document: { version: "liteasy.thin-reading/v1" } })],
    ["omitted", thinReadingArtifact({ node: { visualizationDecision: { status: "omitted" } } })],
    ["node mismatch", thinReadingArtifact({ node: { visualizationDecision: {
      intent: {
        candidateModalities: ["semantic_graph"], evidenceIds: ["evidence-1"],
        expectedLearningGain: "high", nodeId: "node-other", purpose: "explain_structure", requestedBy: "automatic"
      }, status: "accepted"
    } } })],
    ["unknown evidence", thinReadingArtifact({ node: { visualizationDecision: {
      intent: {
        candidateModalities: ["semantic_graph"], evidenceIds: ["evidence-missing"],
        expectedLearningGain: "high", nodeId: "node-1", purpose: "explain_structure", requestedBy: "automatic"
      }, status: "accepted"
    } } })]
  ];
  for (const [name, artifact] of cases) {
    await t.test(name, async () => {
      await assert.rejects(
        () => resolveThinReadingVisualizationSource({
          artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1"
        }, dependencies(artifact).value),
        /thin_reading_visualization_source_invalid/
      );
    });
  }
});

test("rejects paper evidence when current source access is missing", async () => {
  await assert.rejects(
    () => resolveThinReadingVisualizationSource({
      artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1"
    }, dependencies(thinReadingArtifact(), { paperRows: [] }).value),
    /thin_reading_visualization_source_access_revoked/
  );
});

test("resolves desktop evidence to an authorized personal cloud PDF by recorded hash", async (t) => {
  const paperId = "local-1234-1";
  const artifact = thinReadingArtifact({ document: { paperIds: [paperId] } });
  const [span] = artifact.thinReadingDocument.nodes["node-1"].evidence.paperEvidenceSpans;
  span.paperId = paperId;
  span.paperAnchor = { id: span.id, snapshot: { quote: span.quote }, source: { documentHash: contentHash, paperId } };
  const row = { content_hash: contentHash, document_id: "document-own", scope_id: "user-1", scope_type: "user" };
  const input = { artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1" };

  const harness = dependencies(artifact, { paperRows: [row] });
  const result = await resolveThinReadingVisualizationSource(input, harness.value);
  const [, sql, values] = harness.calls[1];
  assert.match(sql, /entry.scope_type = 'user' AND entry.scope_id = \$2 AND reference.content_hash = ANY\(\$3::text\[\]\)/);
  assert.deepEqual(values, [[paperId], "user-1", [contentHash]]);
  assert.deepEqual(result.documents, [{ documentId: "document-own", isPrimary: true, scopeId: "user-1", scopeType: "user", sourceIdentityHash: contentHash }]);
  assert.equal(result.evidence[0].paperId, paperId);
  const rebound = await resolveThinReadingVisualizationSource(input, dependencies(artifact, {
    paperRows: [{ ...row, document_id: "document-copy" }]
  }).value);
  assert.notEqual(rebound.intentHash, result.intentHash);

  for (const [name, paperRows] of [
    ["another account copy", [{ ...row, scope_id: "other-user" }]],
    ["organization copy", [{ ...row, scope_id: "org-1", scope_type: "organization" }]],
    ["a changed document", [{ ...row, document_id: paperId, content_hash: "b".repeat(64) }]],
    ["local-only PDF", []]
  ]) {
    await t.test(name, async () => {
      await assert.rejects(() => resolveThinReadingVisualizationSource(input, dependencies(artifact, { paperRows }).value),
        /thin_reading_visualization_source_access_revoked/);
    });
  }

  const legacyId = `paper-${contentHash}`;
  artifact.thinReadingDocument.paperIds = [legacyId];
  span.paperId = legacyId;
  delete span.paperAnchor;
  const legacy = await resolveThinReadingVisualizationSource(input, dependencies(artifact, { paperRows: [row] }).value);
  assert.equal(legacy.documents[0].documentId, row.document_id);
});

test("requires an unexpired subject-bound grant for external full-text evidence", async () => {
  const externalHash = "b".repeat(64);
  const externalSource = {
    abstract: "External abstract.",
    authors: ["Author"],
    evidenceBasis: "full_text",
    fullTextEvidence: [{
      contentHash: externalHash,
      finalUrl: "https://papers.example/full.pdf",
      id: "external-evidence-1",
      page: 4,
      quote: "External full-text evidence.",
      textExtraction: "embedded"
    }],
    fullTextGrantId: "pdfgrant-12345678",
    id: "external-source-1",
    localPdfContentHash: externalHash,
    provider: "openalex",
    relation: "related",
    relevance: 0.8,
    retrievalQuery: "query",
    sourceId: "W1",
    sourceRecordUrl: "https://openalex.org/W1",
    title: "External",
    url: "https://openalex.org/W1"
  };
  const artifact = thinReadingArtifact({ node: {
    evidence: {
      externalKnowledge: [externalSource.id],
      externalSources: [externalSource],
      paperEvidence: [],
      paperEvidenceSpans: []
    },
    visualizationDecision: {
      intent: {
        candidateModalities: ["semantic_graph"],
        evidenceIds: ["external-evidence-1"],
        expectedLearningGain: "medium",
        nodeId: "node-1",
        purpose: "show_evidence",
        requestedBy: "explicit_user_request"
      },
      status: "accepted"
    }
  } });
  await assert.rejects(
    () => resolveThinReadingVisualizationSource({
      artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1"
    }, dependencies(artifact).value),
    /thin_reading_visualization_external_grant_invalid/
  );

  const result = await resolveThinReadingVisualizationSource({
    artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1"
  }, dependencies(artifact, { grantRows: [{
    connector_source_id: "source-config-1",
    connector_type: "openalex",
    grant_id: "pdfgrant-12345678",
    source_id: "external-source-1",
    source_record_id: "W1",
    source_url: "https://papers.example/full.pdf"
  }] }).value);
  assert.equal(result.evidence[0].kind, "external_full_text");
  assert.equal(result.documents[0].isPrimary, true);
});

test("requires a current subject cache record for external metadata evidence", async () => {
  const source = {
    abstract: "External abstract.",
    authors: ["Author"],
    id: "external-source-1",
    provider: "openalex",
    relation: "related",
    relevance: 0.8,
    retrievalQuery: "query",
    sourceId: "W1",
    sourceRecordUrl: "https://openalex.org/W1",
    title: "External",
    url: "https://openalex.org/W1"
  };
  const artifact = thinReadingArtifact({ node: {
    evidence: { externalKnowledge: [source.id], externalSources: [source], paperEvidence: [], paperEvidenceSpans: [] },
    visualizationDecision: { intent: {
      candidateModalities: ["semantic_graph"], evidenceIds: [source.id], expectedLearningGain: "medium",
      nodeId: "node-1", purpose: "show_evidence", requestedBy: "explicit_user_request"
    }, status: "accepted" }
  } });
  await assert.rejects(
    () => resolveThinReadingVisualizationSource({
      artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1"
    }, dependencies(artifact).value),
    /thin_reading_visualization_external_source_expired/
  );
  const resolved = await resolveThinReadingVisualizationSource({
    artifactId: "artifact-1", nodeId: "node-1", subjectId: "user-1"
  }, dependencies(artifact, { metadataRows: [{ cache_key: "c".repeat(64), cached_source: source }] }).value);
  assert.equal(resolved.evidence[0].abstract, "External abstract.");
});

test("accepts only the selected local evidence without a cloud artifact and scopes identity by account", async () => {
  const intent = thinReadingArtifact().thinReadingDocument.nodes["node-1"].visualizationDecision.intent;
  const input = { subjectId: "account-a", nodeId: "node-1", source: {
    kind: "local_pdf", locale: "zh-CN", intent, documentHash: contentHash, paperId: "paper-local",
    evidence: [{ id: "evidence-1", page: 2, quote: "Synthetic evidence." }]
  }};
  const pool = { async query(sql) {
    assert.match(sql, /entry.scope_type = 'organization'/);
    return { rows: [] };
  }};
  const first = await resolveSubmittedVisualizationSource(input, pool);
  const second = await resolveSubmittedVisualizationSource({ ...input, subjectId: "account-b" }, pool);
  assert.equal(first.documents[0].kind, "user_supplied");
  assert.equal(first.evidence[0].quote, "Synthetic evidence.");
  assert.notEqual(first.documents[0].documentId, second.documents[0].documentId);
  await assert.rejects(() => resolveSubmittedVisualizationSource(input, { async query() { return { rows: [{}] }; } }), /source_access_revoked/);
  await assert.rejects(() => resolveSubmittedVisualizationSource({ ...input, source: { ...input.source, pdf: "bytes" } }, pool), /source_invalid/);
});
