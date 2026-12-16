import { PostgresAiDiagnosticsRepository } from "./aiDiagnosticsRepository.mjs";
import { PostgresAccountLifecycleRepository } from "./accountLifecycleRepository.mjs";
import { AccountLifecycleService } from "./accountLifecycleService.mjs";
import { PostgresAgentArtifactRepository } from "./agentArtifactRepository.mjs";
import { createIdentityVerifier, verifyIdentityProviderReadiness } from "./identityVerifier.mjs";
import { IdentityAdminClient } from "./identityAdminClient.mjs";
import { IntuechoLifecycleClient } from "./intuechoLifecycleClient.mjs";
import { IntuechoLiteratureClient } from "./intuechoLiteratureClient.mjs";
import { CrossrefRecommendationProvider } from "./crossrefRecommendationProvider.mjs";
import { createExternalRetrievalConnectors } from "./externalRetrievalConnectors.mjs";
import {
  ExternalKnowledgeService,
  PostgresExternalKnowledgeRepository
} from "./externalKnowledgeService.mjs";
import { PostgresLibraryRepository } from "./libraryRepository.mjs";
import { ModelProxyService } from "./modelProxyService.mjs";
import { CloudUsageStatistics } from "./cloudUsageStatistics.mjs";
import { PostgresCloudModelUsageRepository } from "./cloudModelUsageRepository.mjs";
import { PostgresInboxRepository } from "./inboxRepository.mjs";
import { createModelUpstreamProviders, probeMeteredModel } from "./modelUpstreamProviders.mjs";
import { verifyPostgresMigrations } from "./migrations.mjs";
import { PostgresOrganizationGovernanceRepository } from "./organizationGovernanceRepository.mjs";
import { PostgresOrganizationPolicyRepository } from "./organizationPolicyRepository.mjs";
import { createPostgresPool, verifyPostgresReadiness } from "./postgres.mjs";
import { PdfUploadService } from "./pdfUploadService.mjs";
import { HttpsPdfSecurityScanner } from "./pdfSecurityScanner.mjs";
import { PostgresPersonalizationRepository } from "./personalizationRepository.mjs";
import { PlatformAdminError, PostgresPlatformAdminRepository } from "./platformAdminRepository.mjs";
import { PostgresRecommendationRepository } from "./recommendationRepository.mjs";
import { RecommendationService } from "./recommendationService.mjs";
import { S3ObjectStore } from "./s3ObjectStore.mjs";
import { SecureExternalPdfDownloader } from "./secureExternalPdfDownloader.mjs";
import { PostgresTeamAnnotationRepository } from "./teamAnnotationRepository.mjs";
import { authorizeLibraryScope } from "./libraryAuthorization.mjs";
import { createPinnedModelFetch, validatePublicProviderEndpoint, VisualizationProviderGateway } from "./visualizationProviderGateway.mjs";
import { EnvironmentVisualizationSecretStore } from "./visualizationSecretStore.mjs";
import { validateVisualizationArtifact } from "./visualizationArtifactValidator.mjs";
import { VisualizationArtifactCompilerRegistry } from "./visualizationArtifactCompiler.mjs";
import { productionStaticScienceVisualizationCompilers } from "./staticScienceVisualizationCompilers.mjs";
import { productionInteractiveMathVisualizationCompilers } from "./interactiveMathVisualizationCompilers.mjs";
import { productionProcessRasterVisualizationCompilers } from "./processRasterVisualizationCompilers.mjs";
import { PostgresVisualizationGenerationRepository } from "./visualizationGenerationRepository.mjs";
import { VisualizationOrchestrationService } from "./visualizationOrchestrationService.mjs";
import { VisualizationOrchestrationWorker } from "./visualizationOrchestrationWorker.mjs";
import { PostgresVisualizationRepository } from "./visualizationRepository.mjs";
import { VisualizationService } from "./visualizationService.mjs";
import { productionVisualizationProviderAdapters } from "./visualizationStructuredProviderAdapter.mjs";
import { ThinReadingVisualizationSourceResolver } from "./thinReadingVisualizationSource.mjs";
import { LocalTesseractRasterOcr } from "./visualizationRasterOcr.mjs";
import { PostgresDeviceControlRepository } from "./deviceControlRepository.mjs";
import { DeviceControlService } from "../../../packages/device-control/src/service.mjs";
import { MarketingContactService } from "./marketingContact.mjs";
import { MarketingWaitlistService, createOssInstallerSigner } from "./marketingWaitlist.mjs";
import { createProviderSecretCipher } from "./providerSecretCipher.mjs";
import { PostgresProviderCredentialRepository } from "./providerCredentialRepository.mjs";

export async function startCloudRuntime(config, dependencies = {}) {
  const pool = dependencies.pool ?? createPostgresPool(config.database);
  const providerCredentials = config.providerMasterKey
    ? new PostgresProviderCredentialRepository(pool, createProviderSecretCipher(config.providerMasterKey)) : null;
  const providerStatus = async () => {
    if (providerCredentials) {
      return config.models?.meteringEnabled && await providerCredentials.hasActiveChat() ? "configured" : "unavailable";
    }
    return Object.keys(modelProviders).length > 0 ? "configured" : "unavailable";
  };
  function managedModel(connection) {
    if (!connection) return null;
    const upstream = createModelUpstreamProviders({ ...config.models, providers: { openai: connection } }, {
      fetchImpl: dependencies.modelFetch ?? createPinnedModelFetch(new URL(connection.baseUrl).origin)
    }).openai;
    return { ...upstream, chatModelId: connection.chatModelId, reasoningEffort: connection.reasoningEffort };
  }
  const objectStore = dependencies.objectStore ?? new S3ObjectStore(config.s3);
  const marketingWaitlist = config.marketingWaitlist ? new MarketingWaitlistService(
    pool, config.marketingWaitlist,
    dependencies.signInstaller ?? createOssInstallerSigner(config.s3, () => objectStore.client.config.credentials(), {
      transferAcceleration: config.marketingWaitlist.transferAcceleration
    })
  ) : undefined;
  const identityVerifier = dependencies.identityVerifier ?? createIdentityVerifier(config.identity);
  const identityReadinessCheck = dependencies.identityReadinessCheck ?? verifyIdentityProviderReadiness;
  const identityAdminClient = dependencies.identityAdminClient ?? new IdentityAdminClient(config.identity);
  const intuechoLifecycleClient = dependencies.intuechoLifecycleClient ??
    new IntuechoLifecycleClient(config.intuecho);
  const literatureAuthorityClient = dependencies.literatureAuthorityClient ??
    dependencies.literatureProjectionVerifier ??
    (config.intuecho?.literatureProjection
      ? new IntuechoLiteratureClient(config.intuecho.literatureProjection, {
          fetchImpl: dependencies.intuechoLiteratureFetch
        })
      : undefined);
  const accountLifecycleRepository = dependencies.accountLifecycleRepository ??
    new PostgresAccountLifecycleRepository(pool);
  const agentArtifactRepository = dependencies.agentArtifactRepository ??
    new PostgresAgentArtifactRepository(pool);
  const deviceControlService = dependencies.deviceControlService ?? new DeviceControlService(new PostgresDeviceControlRepository(pool));
  const platformAdminRepository = dependencies.platformAdminRepository ??
    new PostgresPlatformAdminRepository(pool, { environment: config.environment, identityDirectory: identityAdminClient });
  const accountLifecycleService = dependencies.accountLifecycleService ?? new AccountLifecycleService(
    accountLifecycleRepository,
    identityAdminClient,
    intuechoLifecycleClient,
    platformAdminRepository.guardAccountStatus?.bind(platformAdminRepository)
  );
  const libraryRepository = dependencies.libraryRepository ?? new PostgresLibraryRepository(pool, {
    literatureProjectionVerifier: literatureAuthorityClient
  });
  const cloudModelUsage = dependencies.cloudModelUsage ?? new PostgresCloudModelUsageRepository(pool, config.models);
  const cloudUsageStatistics = new CloudUsageStatistics(pool, identityAdminClient, { enabled: config.models?.meteringEnabled });
  const visualizationRepository = dependencies.visualizationRepository ??
    new PostgresVisualizationRepository(pool, { managedConnections: Boolean(providerCredentials), cloudModelUsage });
  const visualizationArtifactCompilerRegistry = dependencies.visualizationArtifactCompilerRegistry ??
    new VisualizationArtifactCompilerRegistry({
      catalog: dependencies.visualizationBuiltinCatalog,
      compilers: dependencies.visualizationArtifactCompilers ?? {
        ...productionStaticScienceVisualizationCompilers,
        ...productionInteractiveMathVisualizationCompilers,
        ...productionProcessRasterVisualizationCompilers
      },
      validateArtifact: dependencies.visualizationArtifactValidator ?? validateVisualizationArtifact
    });
  const visualizationProviderAdapters = dependencies.visualizationProviderAdapters ??
    productionVisualizationProviderAdapters;
  const visualizationProviderGateway = dependencies.visualizationProviderGateway ??
    (dependencies.visualizationProviderGatewayFactory
      ? dependencies.visualizationProviderGatewayFactory({
        adapters: visualizationProviderAdapters,
        egressPolicy: { allowedHostnames: config.visualization?.egressHostnames ?? [] },
        ...(providerCredentials ? { managedConnections: true } : {}),
        secretStore: providerCredentials ?? new EnvironmentVisualizationSecretStore(config.visualization?.secrets ?? {})
      })
      : new VisualizationProviderGateway({
        adapters: visualizationProviderAdapters,
        egressPolicy: { allowedHostnames: config.visualization?.egressHostnames ?? [] },
        managedConnections: Boolean(providerCredentials),
        secretStore: providerCredentials ?? new EnvironmentVisualizationSecretStore(config.visualization?.secrets ?? {})
      }));
  const visualizationDocumentAuthorizer = dependencies.visualizationDocumentAuthorizer ??
    (async ({ document, subjectId }) => {
      const scope = await authorizeLibraryScope(pool, {
        audience: "liteasy-desktop",
        subject: subjectId
      }, document, "read");
      const current = await libraryRepository.getDownloadablePdf(scope, document?.documentId);
      return {
        allowed: current.contentHash === document?.sourceIdentityHash,
        scopeId: scope.scopeId,
        scopeType: scope.scopeType,
        sourceIdentityHash: current.contentHash
      };
    });
  const visualizationRasterOcr = dependencies.visualizationRasterOcr ?? new LocalTesseractRasterOcr();
  const visualizationService = dependencies.visualizationService ?? new VisualizationService({
    dashboardSample: config.visualization?.dashboardSample,
    compilerRegistry: visualizationArtifactCompilerRegistry,
    authorizeDocument: visualizationDocumentAuthorizer,
    gateway: visualizationProviderGateway,
    objectStore,
    rasterOcr: visualizationRasterOcr,
    repository: visualizationRepository,
    cloudModelUsage,
    validateArtifact: dependencies.visualizationArtifactValidator ?? validateVisualizationArtifact
  });
  const visualizationGenerationRepository = dependencies.visualizationGenerationRepository ??
    new PostgresVisualizationGenerationRepository(pool);
  const thinReadingVisualizationSourceResolver = dependencies.thinReadingVisualizationSourceResolver ??
    new ThinReadingVisualizationSourceResolver({ agentArtifactRepository, pool });
  const visualizationOrchestrationWorker = dependencies.visualizationOrchestrationWorker ??
    new VisualizationOrchestrationWorker({
      compilerRegistry: visualizationArtifactCompilerRegistry,
      generationRepository: visualizationGenerationRepository,
      sourceResolver: thinReadingVisualizationSourceResolver,
      visualizationService
    });
  const visualizationOrchestrationService = dependencies.visualizationOrchestrationService ??
    new VisualizationOrchestrationService({
      compilerRegistry: visualizationArtifactCompilerRegistry,
      generationRepository: visualizationGenerationRepository,
      sourceResolver: thinReadingVisualizationSourceResolver,
      visualizationService,
      worker: visualizationOrchestrationWorker
    });
  const organizationGovernanceRepository = dependencies.organizationGovernanceRepository ??
    new PostgresOrganizationGovernanceRepository(pool);
  const organizationPolicyRepository = dependencies.organizationPolicyRepository ??
    new PostgresOrganizationPolicyRepository(pool);
  const personalizationRepository = dependencies.personalizationRepository ??
    new PostgresPersonalizationRepository(pool);
  const modelProviders = dependencies.modelProviders ?? createModelUpstreamProviders(
    config.models,
    { fetchImpl: dependencies.modelFetch }
  );
  const modelProxyService = dependencies.modelProxyService ?? new ModelProxyService({
    loadPolicy: () => platformAdminRepository.loadModelPolicy(),
    providers: modelProviders,
    resolveProvider: providerCredentials && !dependencies.modelProviders
      ? async () => managedModel(await providerCredentials.resolveChat()) : undefined,
    usageRepository: cloudModelUsage
  });
  const retrievalConfig = config.retrieval ?? {
    contactEmail: config.recommendation.mailto,
    maximumPdfBytes: 32 * 1024 * 1024,
    timeoutMs: config.recommendation.timeoutMs
  };
  const externalRetrievalConnectors = dependencies.externalRetrievalConnectors ??
    createExternalRetrievalConnectors({
      ...retrievalConfig,
      ...(providerCredentials ? { resolveSemanticScholarKey: () => providerCredentials.resolveOptionalRetrieval() } : {})
    }, { fetchImpl: dependencies.retrievalFetch });
  const externalKnowledgeRepository = dependencies.externalKnowledgeRepository ??
    new PostgresExternalKnowledgeRepository(pool);
  const externalPdfDownloader = dependencies.externalPdfDownloader ?? new SecureExternalPdfDownloader({
    contactEmail: retrievalConfig.contactEmail,
    maximumBytes: retrievalConfig.maximumPdfBytes,
    timeoutMs: retrievalConfig.timeoutMs
  });
  const externalKnowledgeService = dependencies.externalKnowledgeService ?? new ExternalKnowledgeService({
    connectors: externalRetrievalConnectors,
    downloader: externalPdfDownloader,
    repository: externalKnowledgeRepository
  });
  const recommendationRepository = dependencies.recommendationRepository ??
    new PostgresRecommendationRepository(pool);
  const recommendationProvider = dependencies.recommendationProvider ??
    new CrossrefRecommendationProvider(config.recommendation);
  const recommendationService = dependencies.recommendationService ??
    new RecommendationService(
      recommendationRepository,
      recommendationProvider,
      externalKnowledgeRepository
    );
  const teamAnnotationRepository = dependencies.teamAnnotationRepository ??
    new PostgresTeamAnnotationRepository(pool);
  const pdfSecurityScanner = dependencies.pdfSecurityScanner ?? (
    dependencies.pdfUploadService
      ? undefined
      : new HttpsPdfSecurityScanner(config.pdfSecurity, { fetchImpl: dependencies.pdfScannerFetch })
  );
  const pdfUploadService = dependencies.pdfUploadService ?? new PdfUploadService(
    libraryRepository,
    objectStore,
    pdfSecurityScanner
  );
  try {
    const postgres = await verifyPostgresReadiness(pool);
    await verifyPostgresMigrations(pool);
    if (providerCredentials) {
      await providerCredentials.importLegacy(config.loadLegacyProviderConfig ?? (() => ({
        visualization: config.visualization?.secrets,
        allowedHostnames: config.visualization?.egressHostnames,
        chat: config.models?.providers?.openai,
        retrieval: config.retrieval?.semanticScholarApiKey
      })));
    } else {
      const { rows: [row] } = await pool.query("SELECT EXISTS(SELECT 1 FROM provider_credential_imports) AS managed");
      if (row?.managed === true) throw new Error("provider_secret_master_key_required_after_import");
    }
    const objectStorage = await objectStore.assertSecurityConfiguration();
    const identity = await identityReadinessCheck(config.identity);
    const rasterOcr = typeof visualizationRasterOcr.assertConfigured === "function"
      ? await visualizationRasterOcr.assertConfigured()
      : { engine: visualizationRasterOcr.engine ?? "injected", languages: [] };
    const storageWorkflows = await pdfUploadService.repairPendingWorkflows();
    const pdfSecurity = await pdfUploadService.assertNoUnverifiedObjects();
    visualizationOrchestrationWorker.scheduleRecovery?.();
    const evidenceCleanup = setInterval(() => {
      void visualizationGenerationRepository.expireSubmittedSources?.().catch(() => {});
      visualizationOrchestrationWorker.scheduleRecovery?.();
    }, 60_000);
    evidenceCleanup.unref();
    const directorySync = setInterval(() => cloudUsageStatistics.startDirectorySync(), 60 * 60 * 1000);
    directorySync.unref();
    // Keep external directory calls out of readiness.
    const initialDirectorySync = setTimeout(() => cloudUsageStatistics.startDirectorySync(), 5000);
    initialDirectorySync.unref();
    return {
      accountLifecycleService,
      agentArtifactRepository,
      deviceControlService,
      cloudUsageStatistics,
      close: async () => {
        clearInterval(evidenceCleanup);
        clearInterval(directorySync);
        clearTimeout(initialDirectorySync);
        try {
          await Promise.all([visualizationOrchestrationService.close?.(), cloudUsageStatistics.close()]);
        } finally {
          await pool.end();
        }
      },
      identityVerifier,
      externalKnowledgeService,
      libraryRepository,
      literatureAuthorityClient,
      modelProxyService,
      providerCredentials,
      providerStatus,
      providerTransport: {
        async validateEndpoint(url) {
          try { await validatePublicProviderEndpoint(url); } catch {
            throw new PlatformAdminError("provider_endpoint_unreachable");
          }
        },
        probeChat: (connection) => probeMeteredModel(managedModel(connection))
      },
      cloudModelUsage,
      aiDiagnosticsRepository: dependencies.aiDiagnosticsRepository ?? new PostgresAiDiagnosticsRepository(pool),
      inboxRepository: dependencies.inboxRepository ?? new PostgresInboxRepository(pool, identityAdminClient),
      objectStore,
      marketingContact: config.marketingContact ? new MarketingContactService(pool, config.marketingContact) : undefined,
      marketingWaitlist,
      organizationGovernanceRepository,
      organizationPolicyRepository,
      personalizationRepository,
      pdfUploadService,
      platformAdminRepository,
      pool,
      recommendationRepository,
      recommendationService,
      teamAnnotationRepository,
      visualizationArtifactCompilerRegistry,
      visualizationGenerationRepository,
      visualizationOrchestrationService,
      visualizationOrchestrationWorker,
      visualizationProviderGateway,
      visualizationRasterOcr,
      visualizationRepository,
      visualizationService,
      readiness: Object.freeze({
        identity: identity.discovery && identity.jwks ? "ready" : "failed",
        migrations: "current",
        modelProxy: await providerStatus(),
        objectStorage: objectStorage.privateAccess ? "ready" : "failed",
        pdfSecurity: pdfSecurity.unverified === 0 ? "ready" : "failed",
        postgres: postgres.writable ? "ready" : "failed",
        rasterOcr: rasterOcr.languages.includes("eng") && rasterOcr.languages.includes("chi_sim") ? "ready" : "injected",
        storageWorkflows: storageWorkflows.scanned === storageWorkflows.repaired ? "current" : "failed"
      })
    };
  } catch (error) {
    await Promise.resolve(visualizationOrchestrationService.close?.()).catch(() => {});
    await pool.end().catch(() => {});
    throw error;
  }
}
