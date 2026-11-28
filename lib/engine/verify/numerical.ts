export interface ExtractedQuantity {
  raw: string;
  value: number;
  unit: string;
  normalizedValue: number;
  normalizedUnit: string;
  isRelativePercent: boolean;
  isCurrency: boolean;
}

const UNIT_CONVERSIONS: Record<string, { base: string; factor: number }> = {
  kb: { base: "bytes", factor: 1024 },
  mb: { base: "bytes", factor: 1024 * 1024 },
  gb: { base: "bytes", factor: 1024 * 1024 * 1024 },
  tb: { base: "bytes", factor: 1024 * 1024 * 1024 * 1024 },
  ms: { base: "seconds", factor: 0.001 },
  s: { base: "seconds", factor: 1 },
  sec: { base: "seconds", factor: 1 },
  second: { base: "seconds", factor: 1 },
  seconds: { base: "seconds", factor: 1 },
  min: { base: "seconds", factor: 60 },
  minute: { base: "seconds", factor: 60 },
  minutes: { base: "seconds", factor: 60 },
  hr: { base: "seconds", factor: 3600 },
  hour: { base: "seconds", factor: 3600 },
  hours: { base: "seconds", factor: 3600 },
  "%": { base: "percent", factor: 1 },
  percent: { base: "percent", factor: 1 },
  usd: { base: "currency_usd", factor: 1 },
  eur: { base: "currency_eur", factor: 1 },
  gbp: { base: "currency_gbp", factor: 1 },
  inr: { base: "currency_inr", factor: 1 },
};

const CURRENCY_PREFIX_MAP: Record<string, string> = {
  $: "currency_usd",
  "€": "currency_eur",
  "£": "currency_gbp",
  "₹": "currency_inr",
};

export function extractQuantities(text: string): ExtractedQuantity[] {
  const out: ExtractedQuantity[] = [];

  // Match suffix-unit quantities (e.g., 100 ms, 40 USD, 12.5 %)
  const suffixRe =
    /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|percent|kb|mb|gb|tb|ms|seconds?|sec|minutes?|min|hours?|hr|usd|eur|gbp|inr)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = suffixRe.exec(text)) !== null) {
    const numeric = Number.parseFloat(match[1].replace(/,/g, ""));
    if (!Number.isFinite(numeric)) continue;
    const unit = match[2].toLowerCase();
    const conv = UNIT_CONVERSIONS[unit];
    const normalizedUnit = conv ? conv.base : unit;
    out.push({
      raw: match[0],
      value: numeric,
      unit,
      normalizedValue: conv ? numeric * conv.factor : numeric,
      normalizedUnit,
      isRelativePercent: normalizedUnit === "percent",
      isCurrency: normalizedUnit.startsWith("currency_"),
    });
  }

  // Match prefix-currency quantities (e.g., $40, €100)
  const prefixRe = /([$€£₹])\s*(\d+(?:,\d{3})*(?:\.\d+)?)\b/g;
  while ((match = prefixRe.exec(text)) !== null) {
    const numeric = Number.parseFloat(match[2].replace(/,/g, ""));
    if (!Number.isFinite(numeric)) continue;
    const symbol = match[1];
    const normalizedUnit = CURRENCY_PREFIX_MAP[symbol] ?? "currency_unknown";
    out.push({
      raw: match[0],
      value: numeric,
      unit: symbol,
      normalizedValue: numeric,
      normalizedUnit,
      isRelativePercent: false,
      isCurrency: true,
    });
  }

  return out;
}

/**
 * Checks whether numerical values in a claim align with its supporting quote
 * when both express comparable normalized units.
 */
export function doClaimNumbersMatchQuote(claimText: string, quoteText: string): boolean {
  const claimNums = extractQuantities(claimText);
  if (claimNums.length === 0) return true;
  const quoteNums = extractQuantities(quoteText);
  if (quoteNums.length === 0) {
    const rawNumbers = claimText.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
    return rawNumbers.every((n) => quoteText.includes(n));
  }

  for (const cn of claimNums) {
    const matchInUnit = quoteNums.find((qn) => qn.normalizedUnit === cn.normalizedUnit);
    if (!matchInUnit) continue;
    const diff = Math.abs(matchInUnit.normalizedValue - cn.normalizedValue);
    const tol = Math.max(1e-6, Math.abs(matchInUnit.normalizedValue) * 0.02);
    if (diff > tol) return false;
  }
  return true;
}
