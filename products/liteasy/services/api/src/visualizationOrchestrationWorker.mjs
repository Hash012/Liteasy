import { createHash, randomUUID } from "node:crypto";
import {
  availableVisualizationModalities,
  visualizationOrchestrationReason
} from "./visualizationOrchestrationService.mjs";
import { rasterProviderPayload } from "./visualizationRasterService.mjs";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function leaseFor(claim) {
  return { owner: claim.leaseOwner, attempt: claim.attempts };
}

function publicationEnvelope(artifact, source) {
  return {
    artifactId: artifact.artifactId,
    body: artifact,
    contentHash: null,
    evidenceHash: digest(source.evidence),
    modality: artifact.modality,
    nodeId: artifact.nodeId,
    specHash: digest(artifact.spec),
    state: "ready"
  };
}

export class VisualizationOrchestrationWorker {
  #active = new Set();
  #controllers = new Map();
  #recoveryScheduled = false;
  #scheduled = false;
  #closed = false;

  constructor({
    compilerRegistry,
    generationRepository,
    queueMicrotaskImpl = queueMicrotask,
    recoveryLimit = 50,
    heartbeatMs = 10_000,
    sourceResolver,
    visualizationService,
    workerId = `visualization-worker-${randomUUID()}`
  }) {
    if (!compilerRegistry || !generationRepository || !sourceResolver || !visualizationService ||
      typeof queueMicrotaskImpl !== "function") {
      throw new Error("visualization_orchestration_worker_dependencies_invalid");
    }
    this.compilerRegistry = compilerRegistry;
    this.generationRepository = generationRepository;
    this.queueMicrotaskImpl = queueMicrotaskImpl;
    this.recoveryLimit = recoveryLimit;
    this.heartbeatMs = heartbeatMs;
    this.sourceResolver = sourceResolver;
    this.visualizationService = visualizationService;
    this.workerId = workerId;
  }

  #key(subjectId, requestId) {
    return `${subjectId}\u0000${requestId}`;
  }

  schedule() {
    if (this.#closed || this.#scheduled) return;
    this.#scheduled = true;
    this.queueMicrotaskImpl(() => {
      this.#scheduled = false;
      void this.drainOne().then((result) => {
        if (result) this.schedule();
      }).catch(() => {});
    });
  }

  scheduleRecovery() {
    if (this.#closed || this.#recoveryScheduled) return;
    this.#recoveryScheduled = true;
    this.queueMicrotaskImpl(() => {
      this.#recoveryScheduled = false;
      if (!this.#closed) void this.recover().catch(() => {});
    });
  }

  abort(subjectId, requestId) {
    this.#controllers.get(this.#key(subjectId, requestId))?.abort();
  }

  async #requestIsRunning(claim) {
    const projection = await this.generationRepository.get(claim.subjectId, claim.requestId);
    if (new Set(["cancel_requested", "cancelled"]).has(projection.status)) throw failure("cancelled");
    if (projection.status !== "running") throw failure("internal_failure");
  }

  async #currentSource(claim) {
    if (claim.sourceExpiresAt && (!claim.submittedSource || new Date(claim.sourceExpiresAt).getTime() <= Date.now())) {
      throw failure("stale_artifact");
    }
    const source = await this.sourceResolver.resolve({
      artifactId: claim.artifactId,
      nodeId: claim.nodeId,
      subjectId: claim.subjectId,
      ...(claim.submittedSource ? { source: claim.submittedSource } : {})
    });
    if (source.artifactRevision !== claim.artifactRevision || source.intentHash !== claim.intentHash ||
      source.nodeId !== claim.nodeId) {
      throw failure("stale_artifact");
    }
    return source;
  }

  async #rollback(subjectId, reservationId, error, traceId) {
    const reason = visualizationOrchestrationReason(error);
    const rollbackError = reason === "validation_failed" ? failure("visualization_validation_failed") : error;
    await this.visualizationService.rollbackGeneratedReservation(subjectId, reservationId, rollbackError, { traceId });
  }

  #throwIfStopped(signal) {
    if (signal.aborted) throw signal.reason ?? failure("cancelled");
  }

  async #rollbackAll(subjectId, reservationIds, error, traceId) {
    const reason = visualizationOrchestrationReason(error);
    const rollbackError = reason === "validation_failed" ? failure("visualization_validation_failed") : error;
    if (typeof this.visualizationService.rollbackGeneratedReservations === "function") {
      await this.visualizationService.rollbackGeneratedReservations(subjectId, reservationIds, rollbackError, { traceId });
      return;
    }
    for (const reservationId of reservationIds) await this.#rollback(subjectId, reservationId, error, traceId);
  }

  async #generateOne(claim, index, signal) {
    let stage = "sources";
    try {
      return await this.#generateOneAtStages(claim, index, signal, (nextStage) => { stage = nextStage; });
    } catch (error) {
      if (error && typeof error === "object") error.visualizationStage ??= stage;
      throw error;
    }
  }

  async #generateOneAtStages(claim, index, signal, setStage) {
    await this.#requestIsRunning(claim);
    const source = await this.#currentSource(claim);
    const capability = await this.visualizationService.accountCapability(claim.subjectId);
    const modalities = availableVisualizationModalities(source, capability, this.compilerRegistry);
    if (capability.allowed !== true) throw failure("capability_unauthorized");
    if (source.intent.requestedBy === "explicit_user_request" && capability.explicitRequestsAllowed !== true) {
      throw failure("capability_unauthorized");
    }
    if (capability.serviceAvailable === true && capability.enabled !== true) throw failure("preference_disabled");
    if (capability.serviceAvailable !== true) throw failure("modality_unavailable");
    if (capability.quota?.available !== true) throw failure("quota_exhausted");
    if (modalities.length === 0) throw failure("modality_unavailable");
    const modality = modalities[index % modalities.length];
    await this.#requestIsRunning(claim);
    setStage("generate");
    const generation = await this.visualizationService.generate(claim.subjectId, {
      providerRequest: {
        dataClass: "paper",
        input: source.providerInput,
        operation: "structured_generation",
        payload: this.compilerRegistry.providerPayload(modality, source)
      },
      reservation: {
        idempotencyKey: `${claim.requestId}:artifact:${index}`,
        modality,
        requestedBy: source.intent.requestedBy === "automatic" ? "automatic" : "explicit"
      }
    }, { signal, traceId: claim.traceId, generationRequestId: claim.requestId, lease: leaseFor(claim) });
    const reservationIds = [generation.reservation.reservationId];
    let submissionStarted = false;
    try {
      this.#throwIfStopped(signal);
      setStage("validate");
      const proposalInput = { modality, nodeId: source.nodeId, proposal: generation.result.text, source };
      const proposal = this.compilerRegistry.prepareProviderProposal
        ? this.compilerRegistry.prepareProviderProposal(proposalInput)
        : modality === "raster_illustration"
          ? this.compilerRegistry.prepareProposal(proposalInput)
          : generation.result.text;
      let primaryGeneration = generation;
      let rasterAsset;
      if (modality === "raster_illustration") {
        rasterProviderPayload(proposal.spec.payload);
        await this.#requestIsRunning(claim);
        await this.#currentSource(claim);
        setStage("generate");
        primaryGeneration = await this.visualizationService.generate(claim.subjectId, {
          providerRequest: {
            dataClass: "paper",
            operation: "image_generation",
            payload: rasterProviderPayload(proposal.spec.payload)
          },
          reservation: {
            idempotencyKey: `${claim.requestId}:artifact:${index}:image`,
            modality,
            reservationGroupId: generation.reservation.reservationGroupId ?? generation.reservation.reservationId,
            requestedBy: source.intent.requestedBy === "automatic" ? "automatic" : "explicit"
          }
        }, { signal, traceId: claim.traceId, generationRequestId: claim.requestId, lease: leaseFor(claim) });
        reservationIds.push(primaryGeneration.reservation.reservationId);
        this.#throwIfStopped(signal);
        setStage("validate");
        rasterAsset = await this.visualizationService.materializeRasterAsset({
          image: primaryGeneration.result,
          sourceIdentityHashes: source.documents.map(({ sourceIdentityHash }) => sourceIdentityHash),
          spec: proposal.spec.payload
        }, { signal, traceId: claim.traceId });
      }
      const artifact = await this.compilerRegistry.compile({
        locale: source.locale,
        modality,
        nodeId: source.nodeId,
        proposal,
        ...(rasterAsset ? { rasterAsset } : {}),
        reservation: primaryGeneration.reservation,
        source
      });
      await this.#requestIsRunning(claim);
      this.#throwIfStopped(signal);
      const current = await this.#currentSource(claim);
      submissionStarted = true;
      setStage("save");
      const publication = await this.visualizationService.submit(claim.subjectId, {
        artifact: publicationEnvelope(artifact, current),
        documents: current.documents,
        modality,
        ...(modality === "raster_illustration" ? { auxiliaryReservationIds: [generation.reservation.reservationId] } : {}),
        reservationId: primaryGeneration.reservation.reservationId,
        routeId: primaryGeneration.reservation.routeId,
        routeRevision: primaryGeneration.reservation.routeRevision
      }, { signal, traceId: claim.traceId, generationRequestId: claim.requestId, lease: leaseFor(claim) });
      return publication.artifact?.artifactId ?? artifact.artifactId;
    } catch (error) {
      if (!submissionStarted) {
        await this.#rollbackAll(claim.subjectId, reservationIds, error, claim.traceId);
      }
      throw error;
    }
  }

  async #finishTerminal(claim, state, reason, error) {
    try {
      const rawCode = error?.code ?? error?.message;
      const code = typeof rawCode === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(rawCode) ? rawCode : null;
      return await this.generationRepository.markTerminal(claim.subjectId, claim.requestId, state, reason,
        leaseFor(claim), { stage: error?.visualizationStage, code });
    } catch (error) {
      const current = await this.generationRepository.get(claim.subjectId, claim.requestId).catch(() => null);
      if (current && new Set(["cancelled", "failed", "omitted", "succeeded"]).has(current.status)) return current;
      throw error;
    }
  }

  async #process(claim, signal) {
    const artifactIds = [];
    try {
      for (let index = 0; index < claim.requestedArtifactCount; index += 1) {
        artifactIds.push(await this.#generateOne(claim, index, signal));
      }
      return await this.generationRepository.markSucceeded(claim.subjectId, claim.requestId, artifactIds, undefined, leaseFor(claim));
    } catch (error) {
      if (error?.code === "visualization_lease_lost" || signal.reason?.code === "visualization_lease_lost") return null;
      const reason = visualizationOrchestrationReason(error);
      if (this.#closed && reason === "cancelled") return null;
      if (artifactIds.length > 0 && reason !== "cancelled") {
        return this.generationRepository.markSucceeded(
          claim.subjectId,
          claim.requestId,
          artifactIds,
          "partial_generation_failed",
          leaseFor(claim)
        );
      }
      try {
        return await this.#finishTerminal(claim, reason === "cancelled" ? "cancelled" : "failed", reason, error);
      } catch (terminalError) {
        if (terminalError?.code === "visualization_lease_lost") return null;
        throw terminalError;
      }
    }
  }

  async drainOne() {
    if (this.#closed) return null;
    const operation = (async () => {
      const claim = await this.generationRepository.claimNext(this.workerId);
      if (!claim) return null;
      const controller = new AbortController();
      const key = this.#key(claim.subjectId, claim.requestId);
      this.#controllers.set(key, controller);
      let renewing = false;
      const heartbeat = typeof this.generationRepository.renewLease === "function" ? setInterval(() => {
        if (renewing || controller.signal.aborted) return;
        renewing = true;
        void this.generationRepository.renewLease(claim.subjectId, claim.requestId, leaseFor(claim))
          .then(async (renewed) => {
            if (renewed) return;
            const current = await this.generationRepository.get(claim.subjectId, claim.requestId);
            controller.abort(failure(current.status === "cancel_requested" ? "cancelled" : "visualization_lease_lost"));
          })
          .catch(() => controller.abort(failure("visualization_lease_lost")))
          .finally(() => { renewing = false; });
      }, this.heartbeatMs) : null;
      heartbeat?.unref?.();
      try {
        return await this.#process(claim, controller.signal);
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        this.#controllers.delete(key);
      }
    })();
    this.#active.add(operation);
    try {
      return await operation;
    } finally {
      this.#active.delete(operation);
    }
  }

  async recover() {
    if (this.#closed) return null;
    const operation = (async () => {
      const recovery = await this.generationRepository.requeueExpired();
      let drained = 0;
      while (!this.#closed && drained < this.recoveryLimit) {
        const result = await this.drainOne();
        if (!result) break;
        drained += 1;
      }
      return { ...recovery, drained };
    })();
    this.#active.add(operation);
    try {
      return await operation;
    } finally {
      this.#active.delete(operation);
    }
  }

  async close() {
    this.#closed = true;
    for (const controller of this.#controllers.values()) controller.abort();
    await Promise.allSettled([...this.#active]);
  }
}
