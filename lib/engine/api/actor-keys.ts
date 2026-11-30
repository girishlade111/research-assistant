import type { AuthenticatedActor } from "@/lib/core/contracts";
import type { ApiKeys } from "@/lib/engine/types";
import { getApiKeysFromEnv } from "@/lib/engine/api/validation";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";

export function resolveActorExecutionApiKeys(actor: AuthenticatedActor): ApiKeys {
  const envKeys = getApiKeysFromEnv();
  const byokKeys = getProviderConfigRepository().resolveExecutionApiKeys(actor);
  return {
    nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
    openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
    providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
    providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
  };
}
