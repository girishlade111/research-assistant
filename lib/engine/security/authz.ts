import type {
  AuthenticatedActor,
  PlatformPermission,
  ResourceScope,
} from "../../core/contracts";
import { ResearchError } from "../errors";
import { authenticateRequest, type AccessContext } from "./access";

const OPERATOR_PERMISSIONS: readonly PlatformPermission[] = [
  "conversations:read",
  "conversations:write",
  "research:execute",
  "settings:read",
  "settings:write",
  "capabilities:read",
  "tools:invoke",
];

/**
 * Converts a verified AccessContext into a server-authoritative AuthenticatedActor.
 * Never trusts client-supplied owner or workspace IDs.
 */
export function actorFromAccessContext(access: AccessContext): AuthenticatedActor {
  return {
    actorId: access.sessionId,
    kind: access.isLocalDevMode ? "local_dev" : "operator",
    sessionId: access.sessionId,
    ownerScope: access.sessionId,
    authenticated: access.authenticated,
    isLocalDevMode: access.isLocalDevMode,
    permissions: OPERATOR_PERMISSIONS,
  };
}

export function authenticateActor(req: Request): {
  actor: AuthenticatedActor;
  access: AccessContext;
} {
  const access = authenticateRequest(req);
  return {
    actor: actorFromAccessContext(access),
    access,
  };
}

export function assertPermission(
  actor: AuthenticatedActor,
  permission: PlatformPermission
): void {
  if (!actor.authenticated || !actor.permissions.includes(permission)) {
    throw new ResearchError(`Missing required permission: ${permission}`, "unauthorized", {
      statusCode: 403,
      retryable: false,
    });
  }
}

export function assertResourceOwnership(
  actor: AuthenticatedActor,
  scope: ResourceScope,
  resourceLabel: string = "resource"
): void {
  if (!actor.authenticated || !actor.ownerScope) {
    throw new ResearchError("Authentication required", "unauthorized", {
      statusCode: 401,
      retryable: false,
    });
  }
  if (scope.ownerScope !== actor.ownerScope) {
    throw new ResearchError(`Access denied to ${resourceLabel}`, "unauthorized", {
      statusCode: 403,
      retryable: false,
    });
  }
}
