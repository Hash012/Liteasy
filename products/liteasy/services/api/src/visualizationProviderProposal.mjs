import { readFileSync } from "node:fs";

const { properties } = JSON.parse(readFileSync(new URL(
  "../../../packages/shared/visualizationArtifact.v1.schema.json", import.meta.url
), "utf8"));
const fields = ["accessibility", "evidenceBindings", "interaction", "semanticObjects"];
const modalities = new Set(["semantic_graph", "physics_process", "raster_illustration"]);

function closedObject(properties) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

function providerShape(schema) {
  if (schema.type === "object") {
    return closedObject(Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => {
      const shape = providerShape(value);
      return [key, schema.required.includes(key) ? shape : { anyOf: [shape, { type: "null" }] }];
    })));
  }
  if (schema.type === "array") return { type: "array", items: providerShape(schema.items) };
  if (Object.hasOwn(schema, "const")) return { type: schema.type, enum: [schema.const] };
  return { type: schema.type, ...(schema.enum ? { enum: schema.enum } : {}) };
}

export function providerProposalVersion(modality) {
  return modalities.has(modality) ? 2 : null;
}

export function providerProposalSchema(modality) {
  if (!providerProposalVersion(modality)) return null;
  const { modality: tag, payload } = properties.spec.oneOf.find((spec) =>
    spec.properties.modality.const === modality).properties;
  const payloadFields = { ...payload.properties };
  delete payloadFields.asset;
  if (modality === "raster_illustration") {
    payloadFields.composition = closedObject({
      width: { type: "integer", const: 1024 },
      height: { type: "integer", const: 1024 },
      aspectRatio: { type: "number", const: 1 }
    });
    const style = payloadFields.styleLock;
    payloadFields.styleLock = { ...style, properties: {
      ...style.properties, prohibitDecorativeClaims: { type: "boolean", const: true }
    } };
  }
  if (modality === "physics_process") {
    payloadFields.initialState = {
      type: "array", items: closedObject({ name: { type: "string" }, value: { type: "number" } })
    };
  }
  return providerShape(closedObject({
    ...Object.fromEntries(fields.map((key) => [key, properties[key]])),
    spec: closedObject({
      modality: tag,
      payload: { ...payload, properties: payloadFields }
    })
  }));
}

function omitNullProperties(value) {
  if (Array.isArray(value)) return value.map(omitNullProperties);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null)
    .map(([name, entry]) => [name, omitNullProperties(entry)]));
}

export function normalizeProviderProposal(modality, proposal) {
  const normalized = omitNullProperties(proposal);
  if (modality === "physics_process") {
    const entries = normalized.spec.payload.initialState.map(({ name, value }) => [name, value]);
    if (new Set(entries.map(([name]) => name)).size !== entries.length ||
      entries.some(([name, value]) => !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) || !Number.isFinite(value))) {
      throw new Error("visualization_proposal_invalid");
    }
    normalized.spec.payload.initialState = Object.fromEntries(entries);
  }
  return normalized;
}
