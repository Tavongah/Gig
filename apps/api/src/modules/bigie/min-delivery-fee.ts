import { parseMinDeliveryFeeCents, parseNewDeliveryFeeCents, parseNewDeliveryUsdToCents } from "@gigflow/shared";

/** Configured floor for new delivery proposals and counteroffers. */
export function configuredMinDeliveryFeeCents(env: NodeJS.ProcessEnv = process.env): number {
  return parseMinDeliveryFeeCents(env.BIGIE_MIN_DELIVERY_FEE_CENTS);
}

export function parseConfiguredNewDeliveryFeeCents(value: unknown, env: NodeJS.ProcessEnv = process.env): number | null {
  return parseNewDeliveryFeeCents(value, configuredMinDeliveryFeeCents(env));
}

export function parseConfiguredNewDeliveryUsdToCents(value: string, env: NodeJS.ProcessEnv = process.env): number | null {
  return parseNewDeliveryUsdToCents(value, configuredMinDeliveryFeeCents(env));
}
