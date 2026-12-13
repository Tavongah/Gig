export const PRODUCTION_API_HOST: string;
export const RELEASE_APP_ENVS: Set<string>;

export class ApiHostRejectedError extends Error {
  readonly host: string;
  constructor(host: string, message: string);
}

export function isApiHostRejectedError(error: unknown): error is ApiHostRejectedError;

export type ApiHostGuardInput = {
  apiUrl: string;
  appEnv?: string | null;
  allowRemoteApi?: string | null;
};

export function resolveAppEnvForApiGuard(input: {
  extraAppEnv?: string | null;
  processAppEnv?: string | null;
}): string;

export function apiHostname(apiUrl: string): string;
export function isLoopbackApiHost(hostname: string): boolean;
export function remoteApiOverrideEnabled(value: string | null | undefined): boolean;
export function assertApiHostAllowed(input: ApiHostGuardInput): void;
export function performGuardedSend<T>(input: ApiHostGuardInput, send: () => T): T;
