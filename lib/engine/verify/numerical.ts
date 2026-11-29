export interface ExtractedQuantity {
  raw: string;
  value: number;
  unit: string;
  normalizedValue: number;
  normalizedUnit: string;
  isRelativePercent: boolean;
  isCurrency: boolean;
}

const SCALE_MULTIPLIERS: Record<string, number> = {
  thousand: 1_000,
  k: 1_000,
  million: 1_000_000,
  m: 1_000_000,
  billion: 1_000_000_000,
  b: 1_000_000_000,
  trillion: 1_000_000_000_000,
  t: 1_000_000_000_000,
};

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
  percentage: { base: "percent", factor: 1 },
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

  // 1. Prefix-currency quantities with optional scale (e.g., $40, $5 million, €1.2 billion, $5M, $5B)
  const prefixRe =
    /([$€£₹])\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion)\b|([KMBT])\b)?/gi;
  let match: RegExpExecArray | null;
  while ((match = prefixRe.exec(text)) !== null) {
    const numeric = Number.parseFloat(match[2].replace(/,/g, ""));
    if (!Number.isFinite(numeric)) continue;
    const symbol = match[1];
    const scaleToken = (match[3] || match[4] || "").toLowerCase();
    const scale = SCALE_MULTIPLIERS[scaleToken] ?? 1;
    const normalizedUnit = CURRENCY_PREFIX_MAP[symbol] ?? "currency_unknown";
    out.push({
      raw: match[0],
      value: numeric,
      unit: scaleToken ? `${symbol} ${scaleToken}` : symbol,
      normalizedValue: numeric * scale,
      normalizedUnit,
      isRelativePercent: false,
      isCurrency: true,
    });
  }

  // 2. Suffix-unit or scale-word quantities (e.g., 100 ms, 40 USD, 12.5 %, 5 million USD, 5 billion)
  const suffixRe =
    /\b(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s+(thousand|million|billion|trillion))?\s*(%|percent|percentage|kb|mb|gb|tb|ms|seconds?|sec|minutes?|min|hours?|hr|usd|eur|gbp|inr)?\b/gi;
  while ((match = suffixRe.exec(text)) !== null) {
    const scaleWord = (match[2] || "").toLowerCase();
    const unit = (match[3] || "").toLowerCase();
    if (!scaleWord && !unit) continue;

    // Avoid duplicating prefix currency matches (e.g. "$5 million")
    const beforeChar = match.index > 0 ? text[match.index - 1] : "";
    if (beforeChar && CURRENCY_PREFIX_MAP[beforeChar]) continue;

    const numeric = Number.parseFloat(match[1].replace(/,/g, ""));
    if (!Number.isFinite(numeric)) continue;

    const scale = SCALE_MULTIPLIERS[scaleWord] ?? 1;
    const conv = unit ? UNIT_CONVERSIONS[unit] : undefined;
    const normalizedUnit = conv ? conv.base : "scaled_count";
    const factor = (conv ? conv.factor : 1) * scale;

    out.push({
      raw: match[0],
      value: numeric,
      unit: [scaleWord, unit].filter(Boolean).join(" "),
      normalizedValue: numeric * factor,
      normalizedUnit,
      isRelativePercent: normalizedUnit === "percent",
      isCurrency: normalizedUnit.startsWith("currency_"),
    });
  }

  return out;
}

/**
 * Checks whether numerical values, units, currencies, scales, and dates in a claim
 * align with its supporting quote.
 */
export function doClaimNumbersMatchQuote(claimText: string, quoteText: string): boolean {
  // Check explicit 4-digit years when both claim and quote mention years
  const claimYears = claimText.match(/\b(19\d{2}|20[0-3]\d)\b/g) ?? [];
  const quoteYears = quoteText.match(/\b(19\d{2}|20[0-3]\d)\b/g) ?? [];
  if (claimYears.length > 0 && quoteYears.length > 0) {
    const quoteYearSet = new Set(quoteYears);
    if (!claimYears.every((y) => quoteYearSet.has(y))) {
      return false;
    }
  }

  const claimNums = extractQuantities(claimText);
  const quoteNums = extractQuantities(quoteText);

  if (claimNums.length === 0) {
    // Check standalone raw numbers when claim asserts numeric figures and quote also has numbers
    const claimRawNums = claimText.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
    const quoteRawNums = quoteText.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
    if (claimRawNums.length > 0 && quoteRawNums.length > 0) {
      const normalizedQuoteSet = new Set(quoteRawNums);
      if (!claimRawNums.every((n) => normalizedQuoteSet.has(n))) {
        return false;
      }
    }
    return true;
  }

  if (quoteNums.length === 0) {
    const rawNumbers = claimText.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
    if (!rawNumbers.every((n) => quoteText.includes(n))) {
      return false;
    }
    // If claim specifies a concrete unit/currency/percent while quote only has bare numbers,
    // allow raw number match only for non-currency/non-percent/non-scale unless exact unit text appears
    for (const cn of claimNums) {
      if (cn.isCurrency || cn.isRelativePercent || cn.normalizedUnit === "scaled_count") {
        return false;
      }
    }
    return true;
  }

  for (const cn of claimNums) {
    const matchesInUnit = quoteNums.filter((qn) => qn.normalizedUnit === cn.normalizedUnit);
    if (matchesInUnit.length === 0) {
      // Explicit unit, currency, percentage, or scale mismatch against quote quantities
      return false;
    }
    const hasCloseMatch = matchesInUnit.some((matchInUnit) => {
      const diff = Math.abs(matchInUnit.normalizedValue - cn.normalizedValue);
      const tol = Math.max(1e-6, Math.abs(matchInUnit.normalizedValue) * 0.02);
      return diff <= tol;
    });
    if (!hasCloseMatch) return false;
  }
  return true;
}
