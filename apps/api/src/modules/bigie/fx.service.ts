import { INTERNATIONAL_FX_CACHE_TTL_MS, convertMinorAmount, normalizeCurrencyCode } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

const FRANKFURTER = "https://api.frankfurter.app/latest";

type RateQuote = {
  baseCurrency: string;
  quoteCurrency: string;
  rate: number;
  source: string;
  retrievedAt: Date;
  expiresAt: Date;
};

async function fetchLiveRate(base: string, quote: string): Promise<RateQuote> {
  const url = `${FRANKFURTER}?from=${encodeURIComponent(base)}&to=${encodeURIComponent(quote)}`;
  const response = await fetch(url);
  if (!response.ok) throw new AppError("The exchange rate could not be retrieved.", 503, "FX_UNAVAILABLE");
  const body = (await response.json()) as { rates?: Record<string, number>; date?: string };
  const rate = body.rates?.[quote];
  if (!rate || !Number.isFinite(rate) || rate <= 0) {
    throw new AppError("The exchange rate could not be retrieved.", 503, "FX_UNAVAILABLE");
  }
  const retrievedAt = new Date();
  return {
    baseCurrency: base,
    quoteCurrency: quote,
    rate,
    source: "frankfurter",
    retrievedAt,
    expiresAt: new Date(retrievedAt.getTime() + INTERNATIONAL_FX_CACHE_TTL_MS)
  };
}

export async function getExchangeRate(baseCurrency: string, quoteCurrency: string): Promise<RateQuote> {
  const base = normalizeCurrencyCode(baseCurrency);
  const quote = normalizeCurrencyCode(quoteCurrency);
  if (!base || !quote) throw new AppError("That currency is not available.", 422, "CURRENCY_UNAVAILABLE");
  if (base === quote) {
    const now = new Date();
    return {
      baseCurrency: base,
      quoteCurrency: quote,
      rate: 1,
      source: "identity",
      retrievedAt: now,
      expiresAt: new Date(now.getTime() + INTERNATIONAL_FX_CACHE_TTL_MS)
    };
  }
  const cached = await prisma.bigieFxRate.findFirst({
    where: { baseCurrency: base, quoteCurrency: quote, expiresAt: { gt: new Date() } },
    orderBy: { retrievedAt: "desc" }
  });
  if (cached) {
    return {
      baseCurrency: cached.baseCurrency,
      quoteCurrency: cached.quoteCurrency,
      rate: Number(cached.rate),
      source: cached.source,
      retrievedAt: cached.retrievedAt,
      expiresAt: cached.expiresAt
    };
  }
  const inverse = await prisma.bigieFxRate.findFirst({
    where: { baseCurrency: quote, quoteCurrency: base, expiresAt: { gt: new Date() } },
    orderBy: { retrievedAt: "desc" }
  });
  if (inverse && Number(inverse.rate) > 0) {
    return {
      baseCurrency: base,
      quoteCurrency: quote,
      rate: 1 / Number(inverse.rate),
      source: inverse.source,
      retrievedAt: inverse.retrievedAt,
      expiresAt: inverse.expiresAt
    };
  }
  const live = await fetchLiveRate(base, quote);
  await prisma.bigieFxRate.create({
    data: {
      baseCurrency: live.baseCurrency,
      quoteCurrency: live.quoteCurrency,
      rate: live.rate,
      source: live.source,
      retrievedAt: live.retrievedAt,
      expiresAt: live.expiresAt
    }
  });
  return live;
}

export async function convertAmount(amountMinor: number, fromCurrency: string, toCurrency: string) {
  const quote = await getExchangeRate(fromCurrency, toCurrency);
  return {
    amountMinor: convertMinorAmount({
      amountMinor,
      fromCurrency,
      toCurrency,
      rate: quote.rate
    }),
    rate: quote.rate,
    source: quote.source,
    retrievedAt: quote.retrievedAt.toISOString(),
    expiresAt: quote.expiresAt.toISOString()
  };
}
