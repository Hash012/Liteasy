import { createHash } from "node:crypto";

const generatedModalities = new Set([
  "semantic_graph", "circuit", "physics_diagram", "biology_structure",
  "geometry_2d", "function_plot", "geometry_3d", "physics_process",
  "reaction_process", "raster_illustration"
]);
const purposes = new Set(["explain_structure", "compare", "show_process", "show_geometry", "show_evidence"]);
const requestedByValues = new Set(["automatic", "explicit_user_request"]);
const learningGains = new Set(["low", "medium", "high"]);
const identifierPattern = /^[A-Za-z0-9._:-]+$/;
const desktopPaperIdPattern = /^paper-([a-f0-9]{64})$/;
const contentHashPattern = /^[a-f0-9]{64}$/;
const maximumEvidenceBytes = 128 * 1024;

export class ThinReadingVisualizationSourceError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function denySource(branch) {
  const error = new ThinReadingVisualizationSourceError("thin_reading_visualization_source_access_revoked", 403);
  error.sourceBranch = branch;
  throw error;
}

function fail(code = "thin_reading_visualization_source_invalid", status) {
  throw new ThinReadingVisualizationSourceError(code, status);
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function boundedText(value, maximum, code = "thin_reading_visualization_source_invalid") {
  if (typeof value !== "string") fail(code);
  const normalized = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > maximum) fail(code);
  return normalized;
}

function identifier(value, maximum = 160) {
  const normalized = boundedText(value, maximum);
  if (!identifierPattern.test(normalized)) fail();
  return normalized;
}

function exactFields(value, allowed) {
  const object = record(value);
  if (!object || Object.keys(object).some((key) => !allowed.has(key))) fail();
  return object;
}

function uniqueStrings(value, minimum, maximum, itemMaximum = 160) {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) fail();
  const normalized = value.map((item) => identifier(item, itemMaximum));
  if (new Set(normalized).size !== normalized.length) fail();
  return normalized;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!record(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function normalizeIntent(value, nodeId) {
  const intent = exactFields(value, new Set([
    "candidateModalities", "graphSubtype", "evidenceIds", "expectedLearningGain", "nodeId", "purpose", "requestedBy"
  ]));
  const candidateModalities = uniqueStrings(intent.candidateModalities, 1, 3, 80);
  if (candidateModalities.some((modality) => !generatedModalities.has(modality))) fail();
  const evidenceIds = uniqueStrings(intent.evidenceIds, 1, 256, 160);
  const expectedLearningGain = boundedText(intent.expectedLearningGain, 16);
  const requestedBy = boundedText(intent.requestedBy, 32);
  const purpose = boundedText(intent.purpose, 32);
  if (identifier(intent.nodeId, 160) !== nodeId || !learningGains.has(expectedLearningGain) ||
    !requestedByValues.has(requestedBy) || !purposes.has(purpose)) fail();
  const { graphSubtype } = intent;
  if (graphSubtype !== undefined && (candidateModalities.length !== 1 || candidateModalities[0] !== "semantic_graph" ||
      !["flowchart", "mindmap", "architecture_diagram", "concept_graph", "timeline", "causal_graph"].includes(graphSubtype))) fail();
  return { ...(graphSubtype ? { graphSubtype } : {}), candidateModalities, evidenceIds, expectedLearningGain, nodeId, purpose, requestedBy };
}

function paperEvidence(spans, requestedEvidenceIds) {
  if (!Array.isArray(spans)) return [];
  const requested = new Set(requestedEvidenceIds);
  return spans.flatMap((candidate) => {
    const span = record(candidate);
    if (!span || !requested.has(span.id)) return [];
    const evidence = {
      id: identifier(span.id, 160),
      kind: "paper",
      paperId: identifier(span.paperId, 160),
      quote: boundedText(span.quote, 16_384)
    };
    const anchor = span.paperAnchor;
    const recordedHash = anchor?.source?.documentHash;
    if (anchor?.id === span.id && anchor.source?.paperId === span.paperId &&
        anchor.snapshot?.quote === span.quote && typeof recordedHash === "string" && contentHashPattern.test(recordedHash)) {
      evidence.documentHash = recordedHash;
    }
    if (span.page !== undefined) {
      if (!Number.isSafeInteger(span.page) || span.page < 1 || span.page > 1_000_000) fail();
      evidence.page = span.page;
    }
    return [evidence];
  });
}

function externalEvidence(sources, requestedEvidenceIds) {
  if (!Array.isArray(sources)) return [];
  const requested = new Set(requestedEvidenceIds);
  const evidence = [];
  for (const candidate of sources) {
    const source = record(candidate);
    if (!source) continue;
    const sourceId = identifier(source.id, 160);
    if (requested.has(sourceId)) {
      evidence.push({
        abstract: boundedText(source.abstract, 16_384),
        id: sourceId,
        kind: "external_metadata",
        source
      });
    }
    if (!Array.isArray(source.fullTextEvidence)) continue;
    for (const item of source.fullTextEvidence) {
      const span = record(item);
      if (!span || !requested.has(span.id)) continue;
      const contentHash = boundedText(span.contentHash, 64);
      if (!/^[a-f0-9]{64}$/.test(contentHash) || source.localPdfContentHash !== contentHash ||
        typeof source.fullTextGrantId !== "string") fail("thin_reading_visualization_external_grant_invalid", 403);
      if (!Number.isSafeInteger(span.page) || span.page < 1 || span.page > 1_000_000) fail();
      evidence.push({
        contentHash,
        grantId: boundedText(source.fullTextGrantId, 200),
        id: identifier(span.id, 160),
        kind: "external_full_text",
        page: span.page,
        quote: boundedText(span.quote, 16_384),
        source,
        sourceId
      });
    }
  }
  return evidence;
}

async function loadPaperSources(pool, subjectId, evidence) {
  if (evidence.length === 0) return new Map();
  const papers = new Map();
  for (const { paperId, documentHash } of evidence) {
    const hashFromId = desktopPaperIdPattern.exec(paperId)?.[1];
    const hash = documentHash ?? hashFromId;
    const previous = papers.get(paperId);
    if (hash && ((previous && previous !== hash) || (hashFromId && hashFromId !== hash))) fail();
    papers.set(paperId, hash ?? previous);
  }
  const contentHashes = [...new Set([...papers.values()].filter(Boolean))];
  const result = await pool.query(`
    SELECT entry.document_id, entry.scope_id, entry.scope_type, reference.content_hash
      FROM library_entries entry
      JOIN storage_object_references reference USING(document_id)
      JOIN storage_objects object ON object.content_hash = reference.content_hash
     WHERE (entry.document_id = ANY($1::text[]) OR
            (entry.scope_type = 'user' AND entry.scope_id = $2 AND reference.content_hash = ANY($3::text[])))
       AND entry.entry_kind = 'pdf' AND entry.status = 'active'
       AND entry.availability = 'available' AND object.status = 'available'
       AND object.security_scan_hash = object.content_hash
       AND (entry.scope_type = 'user' AND entry.scope_id = $2 OR
            entry.scope_type = 'organization' AND EXISTS (
              SELECT 1 FROM organizations organization
              LEFT JOIN organization_members member
                ON member.organization_id = organization.organization_id
               AND member.member_subject = $2
             WHERE organization.organization_id = entry.scope_id
               AND organization.status = 'active'
               AND (organization.owner_subject = $2 OR member.status = 'active')
            ))
     ORDER BY entry.created_at, entry.document_id
  `, [[...papers.keys()], subjectId, contentHashes]);
  const byId = new Map(result.rows.map((row) => [row.document_id, row]));
  const byContentHash = new Map();
  for (const row of result.rows) {
    if (row.scope_type === "user" && row.scope_id === subjectId && !byContentHash.has(row.content_hash)) {
      byContentHash.set(row.content_hash, row);
    }
  }
  return new Map([...papers].flatMap(([id, hash]) => {
    const row = byId.get(id) ?? byContentHash.get(hash);
    return row && (!hash || row.content_hash === hash) ? [[id, {
      documentId: row.document_id,
      scopeId: row.scope_id,
      scopeType: row.scope_type,
      sourceIdentityHash: row.content_hash
    }]] : [];
  }));
}

async function loadMetadataSources(pool, subjectId, sourceIds) {
  if (sourceIds.length === 0) return new Map();
  const result = await pool.query(`
    SELECT cache.cache_key, item.value->'source' AS cached_source
      FROM external_retrieval_cache cache
      CROSS JOIN LATERAL jsonb_array_elements(cache.payload->'items') item(value)
     WHERE cache.subject_id = $1 AND cache.expires_at > now()
       AND item.value->'source'->>'id' = ANY($2::text[])
  `, [subjectId, sourceIds]);
  return new Map(result.rows.map((row) => [row.cached_source?.id, row]));
}

async function loadFullTextGrants(pool, subjectId, grantIds) {
  if (grantIds.length === 0) return new Map();
  const result = await pool.query(`
    SELECT grant_id, source_id, source_record_id, connector_source_id, connector_type, source_url
      FROM external_retrieval_pdf_grants
     WHERE subject_id = $1 AND grant_id = ANY($2::text[]) AND expires_at > now()
  `, [subjectId, grantIds]);
  return new Map(result.rows.map((row) => [row.grant_id, row]));
}

function sameExternalIdentity(stored, current) {
  return record(stored) && stored.id === current.id && stored.sourceId === current.sourceId &&
    stored.provider === current.provider && stored.sourceRecordUrl === current.sourceRecordUrl;
}

export async function resolveSubmittedVisualizationSource(request, pool) {
  const { nodeId, subjectId } = request;
  const input = exactFields(request.source, new Set(["kind", "locale", "intent", "evidence", "documentHash", "paperId"]));
  if (input.kind !== "local_pdf" && input.kind !== "managed_pdf") fail();
  const intent = normalizeIntent(input.intent, nodeId);
  const locale = boundedText(input.locale, 35);
  const paperId = identifier(input.paperId);
  if (!contentHashPattern.test(input.documentHash ?? "")) fail();
  if (!Array.isArray(input.evidence) || input.evidence.length !== intent.evidenceIds.length ||
      Buffer.byteLength(JSON.stringify(input.evidence)) > maximumEvidenceBytes) fail();
  const evidence = input.evidence.map((value) => {
    const span = exactFields(value, new Set(["id", "page", "quote"]));
    if (!Number.isSafeInteger(span.page) || span.page < 1 || span.page > 1_000_000) fail();
    return { id: identifier(span.id), kind: "paper", paperId, page: span.page, quote: boundedText(span.quote, 16_384) };
  });
  if (new Set(evidence.map(({ id }) => id)).size !== evidence.length ||
      intent.evidenceIds.some((id) => !evidence.some((span) => span.id === id))) fail();
  evidence.sort((left, right) => intent.evidenceIds.indexOf(left.id) - intent.evidenceIds.indexOf(right.id));
  let document;
  if (input.kind === "managed_pdf") {
    const sources = await loadPaperSources(pool, subjectId, [{ paperId, documentHash: input.documentHash }]);
    document = sources.get(paperId);
    if (!document) denySource("managed_document");
  } else {
    if (paperId.startsWith("org:")) denySource("organization_reference");
    const protectedSource = await pool.query(`
      SELECT 1 FROM library_entries entry
      JOIN storage_object_references reference USING(document_id)
      WHERE entry.scope_type = 'organization'
        AND (entry.document_id = $1 OR reference.content_hash = $2)
        AND entry.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM library_entries personal
          JOIN storage_object_references personal_reference USING(document_id)
          WHERE personal.scope_type = 'user' AND personal.scope_id = $3
            AND personal.status = 'active' AND personal_reference.content_hash = $2
        ) LIMIT 1
    `, [paperId, input.documentHash, subjectId]);
    if (protectedSource.rows.length) denySource("protected_local_hash");
    const sourceIdentityHash = digest({ subjectId, documentHash: input.documentHash, kind: "user_supplied" });
    document = { documentId: `local:${sourceIdentityHash}`, sourceIdentityHash, kind: "user_supplied" };
  }
  const normalized = evidence.map((span) => ({ ...span, sourceIdentityHash: document.sourceIdentityHash }));
  return {
    artifactRevision: 1,
    documents: [{ ...document, isPrimary: true }],
    evidence: normalized,
    intent,
    intentHash: digest({ locale, intent, evidence: normalized, document }),
    locale,
    nodeId
  };
}

export async function resolveThinReadingVisualizationSource(input, dependencies) {
  const request = exactFields(input, new Set(["artifactId", "nodeId", "subjectId"]));
  const artifactId = identifier(request.artifactId, 120);
  const nodeId = identifier(request.nodeId, 160);
  const subjectId = boundedText(request.subjectId, 300, "identity_subject_invalid");
  if (!dependencies?.agentArtifactRepository || !dependencies?.pool) {
    throw new Error("thin_reading_visualization_source_dependencies_invalid");
  }
  const stored = await dependencies.agentArtifactRepository.get(subjectId, artifactId);
  const artifact = record(stored.artifact);
  const document = record(artifact?.thinReadingDocument);
  if (artifact?.artifactType !== "thin_reading" || document?.version !== "liteasy.thin-reading/v2" ||
    artifact.artifactId !== artifactId || document.artifactId !== artifactId || !Number.isSafeInteger(stored.revision) || stored.revision < 1) {
    fail();
  }
  const node = record(record(document.nodes)?.[nodeId]);
  const decision = record(node?.visualizationDecision);
  if (!node || node.id !== nodeId || decision?.status !== "accepted") fail();
  const intent = normalizeIntent(decision.intent, nodeId);
  const evidenceState = record(node.evidence);
  if (!evidenceState) fail();

  const paper = paperEvidence(evidenceState.paperEvidenceSpans, intent.evidenceIds);
  const external = externalEvidence(evidenceState.externalSources, intent.evidenceIds);
  const allIds = [...paper, ...external].map((item) => item.id);
  if (allIds.length !== intent.evidenceIds.length || new Set(allIds).size !== allIds.length ||
    intent.evidenceIds.some((id) => !allIds.includes(id))) fail();

  const paperIds = [...new Set(paper.map((item) => item.paperId))];
  const paperSources = await loadPaperSources(dependencies.pool, subjectId, paper);
  if (paperIds.some((id) => !contentHashPattern.test(paperSources.get(id)?.sourceIdentityHash ?? ""))) {
    denySource("saved_document");
  }
  const metadataIds = [...new Set(external.filter((item) => item.kind === "external_metadata").map((item) => item.source.id))];
  const metadataSources = await loadMetadataSources(dependencies.pool, subjectId, metadataIds);
  if (metadataIds.some((id) => !sameExternalIdentity(metadataSources.get(id)?.cached_source, external.find((item) => item.source.id === id)?.source))) {
    fail("thin_reading_visualization_external_source_expired", 403);
  }
  const grantIds = [...new Set(external.filter((item) => item.kind === "external_full_text").map((item) => item.grantId))];
  const grants = await loadFullTextGrants(dependencies.pool, subjectId, grantIds);
  if (external.some((item) => item.kind === "external_full_text" && grants.get(item.grantId)?.source_id !== item.sourceId)) {
    fail("thin_reading_visualization_external_grant_invalid", 403);
  }

  const normalizedEvidence = [
    ...paper.map(({ documentHash: _documentHash, ...item }) => ({ ...item, sourceIdentityHash: paperSources.get(item.paperId).sourceIdentityHash })),
    ...external.map((item) => {
      if (item.kind === "external_metadata") {
        const cached = metadataSources.get(item.source.id);
        return {
          abstract: item.abstract,
          id: item.id,
          kind: item.kind,
          sourceId: item.source.id,
          sourceIdentityHash: digest({ cacheKey: cached.cache_key, source: cached.cached_source })
        };
      }
      const grant = grants.get(item.grantId);
      return {
        contentHash: item.contentHash,
        id: item.id,
        kind: item.kind,
        page: item.page,
        quote: item.quote,
        sourceId: item.sourceId,
        sourceIdentityHash: digest({ contentHash: item.contentHash, grant })
      };
    })
  ].sort((left, right) => intent.evidenceIds.indexOf(left.id) - intent.evidenceIds.indexOf(right.id));
  if (Buffer.byteLength(JSON.stringify(normalizedEvidence)) > maximumEvidenceBytes) {
    fail("thin_reading_visualization_evidence_too_large", 413);
  }

  const externalDocuments = external.map((item) => ({
    documentId: item.sourceId ?? item.source.id,
    sourceIdentityHash: normalizedEvidence.find((evidence) => evidence.id === item.id).sourceIdentityHash
  }));
  const uniqueDocuments = new Map([
    ...[...paperSources.values()].map((source) => [source.documentId, source]),
    ...externalDocuments.map((document) => [document.documentId, document])
  ]);
  const documents = [...uniqueDocuments.values()];
  if (documents.length === 0) fail();
  const primaryDocumentId = paperSources.get(document.paperIds?.[0])?.documentId ?? documents[0].documentId;
  const projectedDocuments = documents.map((source) => ({ ...source, isPrimary: source.documentId === primaryDocumentId }));
  if (projectedDocuments.filter((source) => source.isPrimary).length !== 1) fail();

  const locale = boundedText(document.targetLanguage, 35);
  const intentHash = digest({
    artifactRevision: stored.revision,
    evidence: normalizedEvidence.map(({ id, paperId, sourceIdentityHash }) => {
      const documentId = paperSources.get(paperId)?.documentId;
      return { id, sourceIdentityHash, ...(documentId && documentId !== paperId ? { documentId } : {}) };
    }),
    intent,
    nodeId
  });
  return {
    artifactRevision: stored.revision,
    documents: projectedDocuments,
    evidence: normalizedEvidence,
    intent,
    intentHash,
    locale,
    nodeId
  };
}

export class ThinReadingVisualizationSourceResolver {
  constructor(dependencies) {
    this.dependencies = dependencies;
  }

  resolve(input) {
    if (input.source !== undefined) return resolveSubmittedVisualizationSource(input, this.dependencies.pool);
    return resolveThinReadingVisualizationSource(input, this.dependencies);
  }
}
