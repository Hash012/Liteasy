import { rasterProviderPayload } from "./visualizationRasterService.mjs";

const evidence = [{
  id: "probe_evidence",
  page: 1,
  quote: "The filter removes particles, the sensor measures the filtered stream, and the controller records the measurement. A test cart starts at x = 0 and moves at 2 m/s for one second. The process diagram labels the device FILTER."
}];

export function visualizationContractProbe(compilerRegistry, modality) {
  const source = {
    evidence,
    nodeId: "probe_node",
    intent: {
      candidateModalities: [modality],
      evidenceIds: ["probe_evidence"],
      requestedBy: "explicit_user_request",
      purpose: modality === "physics_process" ? "show_process" : "explain_structure"
    }
  };
  return {
    payload: compilerRegistry.providerPayload(modality, source),
    async validate(text) {
      const input = { modality, nodeId: source.nodeId, source, proposal: text };
      const proposal = compilerRegistry.prepareProviderProposal(input);
      const { composition, labels } = proposal.spec.payload;
      if (modality === "raster_illustration") rasterProviderPayload(proposal.spec.payload);
      await compilerRegistry.compile({
        ...input,
        proposal,
        locale: "en-US",
        reservation: { reservationId: "probe_reservation", reservedUnits: 1, routeId: "probe_route" },
        // The structured route only produces the description. Asset materialization is tested separately.
        ...(modality === "raster_illustration" ? {
          rasterAsset: {
            assetRef: `raster:${"a".repeat(64)}`,
            byteLength: 1,
            height: composition.height,
            width: composition.width,
            labelVerification: { engine: "probe-ocr/v1", verifiedLabelIds: labels.map(({ id }) => id) },
            mimeType: "image/png",
            sha256: "a".repeat(64)
          }
        } : {})
      });
    }
  };
}
