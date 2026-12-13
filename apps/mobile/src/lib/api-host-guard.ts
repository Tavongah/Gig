/**
 * Fail-closed API host policy for the mobile client.
 * Implementation is CommonJS so `expo start` can load it from app.config
 * without a TypeScript require hook. Behavior stays in api-host-guard.cjs.
 */
export {
  PRODUCTION_API_HOST,
  RELEASE_APP_ENVS,
  ApiHostRejectedError,
  isApiHostRejectedError,
  resolveAppEnvForApiGuard,
  apiHostname,
  isLoopbackApiHost,
  remoteApiOverrideEnabled,
  assertApiHostAllowed,
  performGuardedSend,
  type ApiHostGuardInput
} from "./api-host-guard.cjs";
