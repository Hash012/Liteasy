import type { SettingsState } from "../settings/settings.types";
import {
  loginCloudAccount,
  logoutCloudAccount,
  registerCloudAccount,
  validateCloudAccountSession,
  type AccountLoginInput,
  type AccountRegistrationInput,
  type AccountTransport
} from "./accountSessionClient";
import { isLoopbackAccountEndpoint } from "./desktopIdentityClient";
import type { AccountSession } from "./account.types";

type AccountSessionRuntimeDeps = {
  boundEndpoint?: string;
  transport?: AccountTransport;
};

function bindDevelopmentSession(session: AccountSession, endpoint: string): AccountSession {
  return session.sessionId.startsWith("ltsy_") ? { ...session, developmentEndpoint: endpoint } : session;
}

export async function createRegisteredCloudAccountSession(
  settings: SettingsState,
  registration: AccountRegistrationInput,
  deps: AccountSessionRuntimeDeps = {}
) {
  const endpoint = settings["models.control_plane_endpoint"];
  if (!import.meta.env.DEV || !isLoopbackAccountEndpoint(endpoint)) {
    throw new Error("development_account_endpoint_required");
  }

  return bindDevelopmentSession(await registerCloudAccount({
    ...registration,
    endpoint,
    transport: deps.transport
  }), endpoint);
}

export async function createAuthenticatedCloudAccountSession(
  settings: SettingsState,
  login: AccountLoginInput,
  deps: AccountSessionRuntimeDeps = {}
) {
  const endpoint = settings["models.control_plane_endpoint"];
  if (!import.meta.env.DEV || !isLoopbackAccountEndpoint(endpoint)) {
    throw new Error("development_account_endpoint_required");
  }
  return bindDevelopmentSession(await loginCloudAccount({
    ...login,
    endpoint,
    transport: deps.transport
  }), endpoint);
}

export async function validateStoredCloudAccountSession(
  settings: SettingsState,
  sessionId: string,
  deps: AccountSessionRuntimeDeps = {}
) {
  const endpoint = deps.boundEndpoint ?? settings["models.control_plane_endpoint"];
  if (!import.meta.env.DEV || !isLoopbackAccountEndpoint(endpoint)) {
    throw new Error("development_account_endpoint_required");
  }
  return bindDevelopmentSession(await validateCloudAccountSession({
    endpoint,
    sessionId,
    transport: deps.transport
  }), endpoint);
}

export async function revokeCloudAccountSession(
  settings: SettingsState,
  sessionId: string,
  deps: AccountSessionRuntimeDeps = {}
) {
  const endpoint = deps.boundEndpoint ?? settings["models.control_plane_endpoint"];
  if (!import.meta.env.DEV || !isLoopbackAccountEndpoint(endpoint)) {
    throw new Error("development_account_endpoint_required");
  }
  await logoutCloudAccount({
    endpoint,
    sessionId,
    transport: deps.transport
  });
}
