import Papa from "papaparse";
import type {
  ChartSpecModel,
  DatasetColumnProfile,
  DatasetContentModel,
} from "../../core/artifacts";
import { ResearchError } from "../errors";
import { escapeHtml } from "../report/exports";

const MAX_ANALYSIS_ROWS = 2000;
const MAX_ANALYSIS_COLS = 50;

export interface NumericStatsSummary {
  column: string;
  count: number;
  missingCount: number;
  sum: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  range: number;
  populationVariance: number;
  sampleVariance: number | null;
  populationStdDev: number;
  sampleStdDev: number | null;
  p25: number;
  p75: number;
}

export interface CategoricalSummary {
  column: string;
  count: number;
  missingCount: number;
  uniqueCount: number;
  topFrequencies: Array<{ value: string; count: number; percentage: number }>;
}

export interface DatasetAnalysisReport {
  rowCount: number;
  columnCount: number;
  duplicateRowCount: number;
  columns: DatasetColumnProfile[];
  numericStats: NumericStatsSummary[];
  categoricalStats: CategoricalSummary[];
  qualityWarnings: string[];
}

export function parseCsvOrJsonToDataset(input: {
  title?: string;
  csvText?: string;
  jsonRows?: Array<Record<string, unknown>>;
}): DatasetContentModel {
  let rawRows: Array<Record<string, unknown>> = [];
  let sourceFormat: DatasetContentModel["sourceFormat"] = "json";

  if (input.csvText !== undefined) {
    sourceFormat = "csv";
    const parsed = Papa.parse<Record<string, unknown>>(input.csvText.trim(), {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });
    rawRows = parsed.data.slice(0, MAX_ANALYSIS_ROWS);
  } else if (input.jsonRows) {
    rawRows = input.jsonRows.slice(0, MAX_ANALYSIS_ROWS);
  }

  const truncated =
    (input.csvText ? input.csvText.split(/\r?\n/).length - 1 > MAX_ANALYSIS_ROWS : false) ||
    (input.jsonRows ? input.jsonRows.length > MAX_ANALYSIS_ROWS : false);

  const colNames = Array.from(
    new Set(rawRows.flatMap((r) => Object.keys(r)))
  ).slice(0, MAX_ANALYSIS_COLS);

  const columns: DatasetColumnProfile[] = colNames.map((name) => {
    let missingCount = 0;
    let numericCount = 0;
    let boolCount = 0;
    let dateCount = 0;
    let stringCount = 0;
    const uniq = new Set<string>();

    for (const row of rawRows) {
      const val = row[name];
      if (val === null || val === undefined || (typeof val === "string" && val.trim() === "")) {
        missingCount++;
        continue;
      }
      uniq.add(String(val));
      if (typeof val === "boolean" || val === "true" || val === "false") {
        boolCount++;
      } else if (typeof val === "number" && Number.isFinite(val)) {
        numericCount++;
      } else if (typeof val === "string" && Number.isFinite(Number(val.trim()))) {
        numericCount++;
      } else if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val.trim()) && Number.isFinite(Date.parse(val))) {
        dateCount++;
      } else {
        stringCount++;
      }
    }

    const nonNullCount = rawRows.length - missingCount;
    let inferredType: DatasetColumnProfile["inferredType"] = "string";
    if (nonNullCount > 0) {
      if (numericCount === nonNullCount) inferredType = "number";
      else if (boolCount === nonNullCount) inferredType = "boolean";
      else if (dateCount === nonNullCount) inferredType = "date";
      else if (numericCount > 0 || boolCount > 0 || dateCount > 0) {
        inferredType = stringCount > 0 ? "mixed" : "string";
      }
    }

    return {
      name,
      inferredType,
      nonNullCount,
      missingCount,
      uniqueCount: uniq.size,
    };
  });

  return {
    title: input.title || "Dataset",
    sourceFormat,
    columns,
    rows: rawRows,
    ...(truncated ? { truncated } : {}),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function analyzeDatasetDeterministic(dataset: DatasetContentModel): DatasetAnalysisReport {
  const seenRows = new Set<string>();
  let duplicateRowCount = 0;
  for (const row of dataset.rows) {
    const key = JSON.stringify(row);
    if (seenRows.has(key)) duplicateRowCount++;
    else seenRows.add(key);
  }

  const numericStats: NumericStatsSummary[] = [];
  const categoricalStats: CategoricalSummary[] = [];
  const qualityWarnings: string[] = [];

  if (dataset.rows.length === 0) {
    qualityWarnings.push("Dataset contains 0 rows.");
  }
  if (duplicateRowCount > 0) {
    qualityWarnings.push(`Detected ${duplicateRowCount} exact duplicate row(s).`);
  }

  for (const col of dataset.columns) {
    if (col.missingCount > 0) {
      qualityWarnings.push(`Column "${col.name}" has ${col.missingCount} missing value(s).`);
    }
    if (col.inferredType === "number") {
      const nums: number[] = [];
      for (const row of dataset.rows) {
        const raw = row[col.name];
        if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) continue;
        const n = typeof raw === "number" ? raw : Number(String(raw).trim());
        if (Number.isFinite(n)) nums.push(n);
      }
      if (nums.length > 0) {
        const sorted = [...nums].sort((a, b) => a - b);
        const sum = nums.reduce((a, b) => a + b, 0);
        const mean = sum / nums.length;
        const sqDiff = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0);
        const popVar = sqDiff / nums.length;
        const sampleVar = nums.length > 1 ? sqDiff / (nums.length - 1) : null;
        numericStats.push({
          column: col.name,
          count: nums.length,
          missingCount: col.missingCount,
          sum,
          mean,
          median: percentile(sorted, 0.5),
          min: sorted[0],
          max: sorted[sorted.length - 1],
          range: sorted[sorted.length - 1] - sorted[0],
          populationVariance: popVar,
          sampleVariance: sampleVar,
          populationStdDev: Math.sqrt(popVar),
          sampleStdDev: sampleVar !== null ? Math.sqrt(sampleVar) : null,
          p25: percentile(sorted, 0.25),
          p75: percentile(sorted, 0.75),
        });
      }
    } else {
      const freq = new Map<string, number>();
      let valid = 0;
      for (const row of dataset.rows) {
        const raw = row[col.name];
        if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) continue;
        valid++;
        const s = String(raw);
        freq.set(s, (freq.get(s) ?? 0) + 1);
      }
      const topFrequencies = Array.from(freq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([value, count]) => ({
          value,
          count,
          percentage: valid > 0 ? Math.round((count / valid) * 10000) / 100 : 0,
        }));
      categoricalStats.push({
        column: col.name,
        count: valid,
        missingCount: col.missingCount,
        uniqueCount: col.uniqueCount,
        topFrequencies,
      });
    }
  }

  return {
    rowCount: dataset.rows.length,
    columnCount: dataset.columns.length,
    duplicateRowCount,
    columns: dataset.columns,
    numericStats,
    categoricalStats,
    qualityWarnings,
  };
}

export function transformDatasetDeterministic(
  dataset: DatasetContentModel,
  params: {
    selectColumns?: string[];
    renameColumns?: Record<string, string>;
    filterColumn?: string;
    filterOp?: "eq" | "neq" | "contains" | "gt" | "lt";
    filterValue?: string;
    deduplicate?: boolean;
  }
): DatasetContentModel {
  let rows = dataset.rows.map((r) => ({ ...r }));

  if (params.filterColumn && params.filterOp) {
    const colExists = dataset.columns.some((c) => c.name === params.filterColumn);
    if (!colExists) {
      throw new ResearchError(`Filter column "${params.filterColumn}" not found`, "invalid_request", {
        statusCode: 400,
      });
    }
    const target = params.filterValue ?? "";
    rows = rows.filter((row) => {
      const val = row[params.filterColumn!];
      if (params.filterOp === "eq") return String(val ?? "") === target;
      if (params.filterOp === "neq") return String(val ?? "") !== target;
      if (params.filterOp === "contains") return String(val ?? "").toLowerCase().includes(target.toLowerCase());
      const a = Number(val);
      const b = Number(target);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      return params.filterOp === "gt" ? a > b : a < b;
    });
  }

  if (params.deduplicate) {
    const seen = new Set<string>();
    rows = rows.filter((r) => {
      const k = JSON.stringify(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  if (params.selectColumns && params.selectColumns.length > 0) {
    const allow = new Set(params.selectColumns);
    rows = rows.map((row) => {
      const projected: Record<string, unknown> = {};
      for (const k of allow) {
        if (k in row) projected[k] = row[k];
      }
      return projected;
    });
  }

  if (params.renameColumns && Object.keys(params.renameColumns).length > 0) {
    rows = rows.map((row) => {
      const renamed: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        const nextKey = params.renameColumns![k] ?? k;
        renamed[nextKey] = v;
      }
      return renamed;
    });
  }

  return parseCsvOrJsonToDataset({
    title: `${dataset.title} (Transformed)`,
    jsonRows: rows,
  });
}

export function pivotDatasetSummary(
  dataset: DatasetContentModel,
  params: {
    groupByColumn: string;
    valueColumn?: string;
    aggregation?: "sum" | "avg" | "count" | "min" | "max";
  }
): Array<{ group: string; count: number; value: number | null }> {
  const agg = params.aggregation ?? "count";
  if (!dataset.columns.some((c) => c.name === params.groupByColumn)) {
    throw new ResearchError(`Group column "${params.groupByColumn}" not found`, "invalid_request", {
      statusCode: 400,
    });
  }
  const groups = new Map<string, number[]>();
  const counts = new Map<string, number>();

  for (const row of dataset.rows) {
    const gKey = String(row[params.groupByColumn] ?? "(missing)");
    counts.set(gKey, (counts.get(gKey) ?? 0) + 1);
    if (params.valueColumn) {
      const raw = row[params.valueColumn];
      const n = typeof raw === "number" ? raw : Number(raw);
      if (Number.isFinite(n)) {
        const arr = groups.get(gKey) ?? [];
        arr.push(n);
        groups.set(gKey, arr);
      }
    }
  }

  return Array.from(counts.entries()).map(([group, count]) => {
    if (agg === "count" || !params.valueColumn) {
      return { group, count, value: count };
    }
    const vals = groups.get(group) ?? [];
    if (vals.length === 0) return { group, count, value: null };
    const value =
      agg === "sum"
        ? vals.reduce((a, b) => a + b, 0)
        : agg === "avg"
          ? vals.reduce((a, b) => a + b, 0) / vals.length
          : agg === "min"
            ? Math.min(...vals)
            : Math.max(...vals);
    return { group, count, value };
  });
}

export function computePearsonCorrelation(
  dataset: DatasetContentModel,
  colA: string,
  colB: string
): { pairs: number; correlation: number | null; note?: string } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of dataset.rows) {
    const rawX = r[colA];
    const rawY = r[colB];
    if (
      rawX === null ||
      rawX === undefined ||
      rawX === "" ||
      rawY === null ||
      rawY === undefined ||
      rawY === ""
    ) {
      continue;
    }
    const x = Number(rawX);
    const y = Number(rawY);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length < 2) {
    return { pairs: xs.length, correlation: null, note: "At least 2 numeric pairs required" };
  }
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den === 0) return { pairs: xs.length, correlation: null, note: "Zero variance in series" };
  return { pairs: xs.length, correlation: Math.round((num / den) * 10000) / 10000 };
}

export function renderChartSvg(spec: ChartSpecModel): string {
  const w = 640;
  const h = 340;
  const padL = 56;
  const padR = 24;
  const padT = 44;
  const padB = 48;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const palette = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4"];

  const allVals = spec.series.flatMap((s) => s.values);
  const maxVal = Math.max(1, ...allVals);
  const minVal = Math.min(0, ...allVals);
  const span = maxVal - minVal || 1;
  const elements: string[] = [];

  elements.push(`<rect width="${w}" height="${h}" fill="#0f172a" rx="8" />`);
  elements.push(`<text x="${w / 2}" y="26" text-anchor="middle" fill="#f8fafc" font-size="14" font-family="sans-serif" font-weight="600">${escapeHtml(spec.title)}</text>`);

  if (spec.chartType === "pie" || spec.chartType === "donut") {
    const vals = spec.series[0]?.values ?? [];
    const sum = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = w / 2 - 60;
    const cy = h / 2 + 10;
    const r = 100;
    let angle = -Math.PI / 2;
    vals.forEach((v, idx) => {
      const slice = (Math.max(0, v) / sum) * Math.PI * 2;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle + slice);
      const y2 = cy + r * Math.sin(angle + slice);
      const large = slice > Math.PI ? 1 : 0;
      const col = palette[idx % palette.length];
      elements.push(
        `<path d="M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${col}" />`
      );
      elements.push(`<rect x="${w - 180}" y="${60 + idx * 20}" width="10" height="10" fill="${col}" />`);
      elements.push(`<text x="${w - 164}" y="${69 + idx * 20}" fill="#cbd5e1" font-size="11" font-family="sans-serif">${escapeHtml(spec.labels[idx] ?? `Item ${idx + 1}`)} (${v})</text>`);
      angle += slice;
    });
    if (spec.chartType === "donut") {
      elements.push(`<circle cx="${cx}" cy="${cy}" r="48" fill="#0f172a" />`);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(spec.title)}">${elements.join("")}</svg>`;
  }

  elements.push(`<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#475569" stroke-width="1" />`);
  elements.push(`<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#475569" stroke-width="1" />`);

  const n = Math.max(1, spec.labels.length);
  const groupW = plotW / n;

  if (spec.chartType === "line" || spec.chartType === "area" || spec.chartType === "scatter") {
    spec.series.forEach((s, sIdx) => {
      const col = s.color || palette[sIdx % palette.length];
      const pts = s.values.map((v, i) => {
        const x = padL + groupW * (i + 0.5);
        const y = padT + plotH - ((v - minVal) / span) * plotH;
        return { x, y };
      });
      if (spec.chartType !== "scatter" && pts.length > 1) {
        const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
        elements.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="2.5" />`);
      }
      pts.forEach((p) => elements.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${col}" />`));
    });
  } else {
    const sCount = spec.series.length;
    const barW = Math.max(6, (groupW * 0.72) / (spec.chartType === "stacked_bar" ? 1 : sCount));
    for (let i = 0; i < spec.labels.length; i++) {
      let stackOffset = 0;
      spec.series.forEach((s, sIdx) => {
        const val = s.values[i] ?? 0;
        const barH = (Math.max(0, val) / span) * plotH;
        const col = s.color || palette[sIdx % palette.length];
        const x =
          spec.chartType === "stacked_bar"
            ? padL + i * groupW + groupW * 0.14
            : padL + i * groupW + groupW * 0.14 + sIdx * barW;
        const y = padT + plotH - barH - stackOffset;
        elements.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" fill="${col}" rx="2" />`);
        if (spec.chartType === "stacked_bar") stackOffset += barH;
      });
    }
  }

  spec.labels.slice(0, 12).forEach((lbl, i) => {
    const x = padL + (i + 0.5) * (plotW / Math.min(12, Math.max(1, spec.labels.length)));
    elements.push(`<text x="${x.toFixed(1)}" y="${h - 18}" text-anchor="middle" fill="#94a3b8" font-size="10" font-family="sans-serif">${escapeHtml(lbl.slice(0, 12))}</text>`);
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(spec.title)}">${elements.join("")}</svg>`;
}
