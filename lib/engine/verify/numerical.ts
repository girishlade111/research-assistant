export interface ExtractedQuantity {
  raw: string;
  value: number;
  unit: string;
  normalizedValue: number;
  normalizedUnit: string;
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
};

export function extractQuantities(text: string): ExtractedQuantity[] {
  const re = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|percent|kb|mb|gb|tb|ms|seconds?|sec|minutes?|min|hours?|hr)\b/gi;
  const out: ExtractedQuantity[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const numeric = Number.parseFloat(match[1].replace(/,/g, ""));
    if (!Number.isFinite(numeric)) continue;
    const unit = match[2].toLowerCase();
    const conv = UNIT_CONVERSIONS[unit];
    out.push({
      raw: match[0],
      value: numeric,
      unit,
      normalizedValue: conv ? numeric * conv.factor : numeric,
      normalizedUnit: conv ? conv.base : unit,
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
    // Also check raw integer/decimal presence in quote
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
