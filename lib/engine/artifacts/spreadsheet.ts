import Papa from "papaparse";
import type {
  SpreadsheetCellValue,
  SpreadsheetSheetModel,
  SpreadsheetWorkbookModel,
} from "../../core/artifacts";
import { safeEvaluateMathExpression } from "../tools/builtin-tools";
import { sanitizeCsvCell } from "../report/exports";

const MAX_ROWS = 1000;
const MAX_COLS = 50;

function colLettersToIndex(letters: string): number {
  let idx = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseCellAddress(ref: string): { rowIdx: number; colIdx: number } | null {
  const m = /^([A-Z]{1,3})(\d{1,4})$/i.exec(ref.trim());
  if (!m) return null;
  const colIdx = colLettersToIndex(m[1]);
  const rowNum = Number(m[2]);
  // Row 1 in spreadsheets corresponds to header labels when exported; data rows start at row 2 (or 0-indexed rowNum - 2)
  // Support both 1-based data access neatly: if rowNum === 1 and no numeric data, treat row 1 as row 0 if sheet has data,
  // standard Excel convention: row 1 is header, row 2 is data row index 0.
  const rowIdx = rowNum - 2;
  if (colIdx < 0 || colIdx >= MAX_COLS || rowIdx < -1 || rowIdx >= MAX_ROWS) return null;
  return { rowIdx: Math.max(0, rowIdx), colIdx };
}

function splitTopLevelArgs(argStr: string): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let inQuotes = false;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === '"' && argStr[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      cur += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        out.push(cur.trim());
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function resolveRangeValues(
  sheet: SpreadsheetSheetModel,
  expr: string,
  evalCell: (r: number, c: number) => SpreadsheetCellValue
): Array<string | number | boolean | null> {
  const trimmed = expr.trim();
  const rangeMatch = /^([A-Z]{1,3}\d{1,4}):([A-Z]{1,3}\d{1,4})$/i.exec(trimmed);
  if (rangeMatch) {
    const start = parseCellAddress(rangeMatch[1]);
    const end = parseCellAddress(rangeMatch[2]);
    if (!start || !end) throw new Error("#REF!");
    const vals: Array<string | number | boolean | null> = [];
    const rMin = Math.min(start.rowIdx, end.rowIdx);
    const rMax = Math.max(start.rowIdx, end.rowIdx);
    const cMin = Math.min(start.colIdx, end.colIdx);
    const cMax = Math.max(start.colIdx, end.colIdx);
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const v = evalCell(r, c);
        if (v.valueType === "error") throw new Error(v.error || "#VALUE!");
        vals.push(v.computed ?? v.raw);
      }
    }
    return vals;
  }

  const single = parseCellAddress(trimmed);
  if (single) {
    const v = evalCell(single.rowIdx, single.colIdx);
    if (v.valueType === "error") throw new Error(v.error || "#VALUE!");
    return [v.computed ?? v.raw];
  }

  return [trimmed.replace(/^"|"$/g, "")];
}

function toFiniteNumbers(values: Array<string | number | boolean | null>): number[] {
  const nums: number[] = [];
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
    else if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) {
      nums.push(Number(v));
    }
  }
  return nums;
}

function matchesCriterion(val: unknown, criterionRaw: string): boolean {
  const crit = criterionRaw.trim().replace(/^"|"$/g, "");
  const m = /^(<=|>=|<>|<|>|=)(.+)$/.exec(crit);
  if (m) {
    const op = m[1];
    const targetNum = Number(m[2]);
    const valNum = Number(val);
    if (Number.isFinite(targetNum) && Number.isFinite(valNum)) {
      if (op === ">") return valNum > targetNum;
      if (op === "<") return valNum < targetNum;
      if (op === ">=") return valNum >= targetNum;
      if (op === "<=") return valNum <= targetNum;
      if (op === "<>") return valNum !== targetNum;
      return valNum === targetNum;
    }
    if (op === "=") return String(val ?? "") === m[2];
    if (op === "<>") return String(val ?? "") !== m[2];
    return false;
  }
  return String(val ?? "").toLowerCase() === crit.toLowerCase();
}

export function evaluateWorkbookFormulas(workbook: SpreadsheetWorkbookModel): SpreadsheetWorkbookModel {
  const nextSheets = workbook.sheets.slice(0, 12).map((sheet) => {
    const rows = sheet.rows.slice(0, MAX_ROWS);
    const cols = sheet.columns.slice(0, MAX_COLS);
    const evaluatedRows = rows.map((r) => ({ ...r }));
    const cache = new Map<string, SpreadsheetCellValue>();

    const evaluateCell = (rowIdx: number, colIdx: number, visiting: Set<string>): SpreadsheetCellValue => {
      const key = `${rowIdx}:${colIdx}`;
      if (cache.has(key)) return cache.get(key)!;
      if (visiting.has(key)) {
        return { raw: "#REF!", computed: "#REF!", valueType: "error", error: "Circular reference detected (#CYCLE!)" };
      }

      const row = evaluatedRows[rowIdx];
      const col = cols[colIdx];
      if (!row || !col) {
        return { raw: null, computed: null, valueType: "string" };
      }

      const cell = row[col.key] ?? { raw: null, valueType: "string" as const };
      // Imported untrusted CSV text starting with '=' MUST NEVER execute as a formula automatically
      if (cell.isUntrustedImport || cell.valueType !== "formula" || !cell.formula?.startsWith("=")) {
        const val: SpreadsheetCellValue = {
          ...cell,
          computed: cell.raw,
        };
        cache.set(key, val);
        return val;
      }

      visiting.add(key);
      try {
        const evalSub = (expr: string): string | number | boolean | null => {
          const clean = expr.trim();
          const fnMatch = /^([A-Z]+)\((.*)\)$/i.exec(clean);
          if (fnMatch) {
            const fnName = fnMatch[1].toUpperCase();
            const args = splitTopLevelArgs(fnMatch[2]);
            const nested = (r: number, c: number) => evaluateCell(r, c, new Set(visiting));

            if (fnName === "SUM" || fnName === "AVERAGE" || fnName === "MIN" || fnName === "MAX" || fnName === "MEDIAN" || fnName === "COUNT" || fnName === "COUNTA") {
              const allVals = args.flatMap((a) => resolveRangeValues(sheet, a, nested));
              const nums = toFiniteNumbers(allVals);
              if (fnName === "COUNT") return nums.length;
              if (fnName === "COUNTA") return allVals.filter((v) => v !== null && v !== "").length;
              if (nums.length === 0) {
                if (fnName === "AVERAGE" || fnName === "MEDIAN") throw new Error("#DIV/0!");
                return 0;
              }
              if (fnName === "SUM") return nums.reduce((a, b) => a + b, 0);
              if (fnName === "AVERAGE") return nums.reduce((a, b) => a + b, 0) / nums.length;
              if (fnName === "MIN") return Math.min(...nums);
              if (fnName === "MAX") return Math.max(...nums);
              const sorted = [...nums].sort((a, b) => a - b);
              const mid = Math.floor(sorted.length / 2);
              return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
            }

            if (fnName === "ROUND") {
              if (args.length < 1 || args.length > 2) throw new Error("#VALUE!");
              const n = Number(evalSub(args[0]));
              const digits = args[1] !== undefined ? Number(evalSub(args[1])) : 0;
              if (!Number.isFinite(n) || !Number.isFinite(digits)) throw new Error("#VALUE!");
              const factor = 10 ** Math.trunc(digits);
              return Math.round(n * factor) / factor;
            }

            if (fnName === "IF") {
              if (args.length !== 3) throw new Error("#VALUE!");
              const condRaw = args[0];
              const cmpMatch = /^(.+?)(<=|>=|<>|<|>|=)(.+)$/.exec(condRaw);
              let passed = false;
              if (cmpMatch) {
                const leftVal = evalSub(cmpMatch[1]);
                const rightVal = evalSub(cmpMatch[3]);
                const op = cmpMatch[2];
                const lNum = Number(leftVal);
                const rNum = Number(rightVal);
                if (Number.isFinite(lNum) && Number.isFinite(rNum)) {
                  passed =
                    op === ">" ? lNum > rNum : op === "<" ? lNum < rNum : op === ">=" ? lNum >= rNum : op === "<=" ? lNum <= rNum : op === "<>" ? lNum !== rNum : lNum === rNum;
                } else {
                  passed = op === "<>" ? String(leftVal) !== String(rightVal) : String(leftVal) === String(rightVal);
                }
              } else {
                passed = Boolean(evalSub(condRaw));
              }
              return evalSub(passed ? args[1] : args[2]);
            }

            if (fnName === "COUNTIF" || fnName === "SUMIF") {
              if (args.length < 2) throw new Error("#VALUE!");
              const rangeVals = resolveRangeValues(sheet, args[0], nested);
              const crit = args[1];
              const sumVals = args[2] ? resolveRangeValues(sheet, args[2], nested) : rangeVals;
              let acc = 0;
              let cnt = 0;
              for (let i = 0; i < rangeVals.length; i++) {
                if (matchesCriterion(rangeVals[i], crit)) {
                  cnt++;
                  const num = Number(sumVals[i]);
                  if (Number.isFinite(num)) acc += num;
                }
              }
              return fnName === "COUNTIF" ? cnt : acc;
            }

            throw new Error(`#NAME? Unsupported function ${fnName}`);
          }

          if (/^".*"$/.test(clean)) return clean.slice(1, -1);
          if (/^[A-Z]{1,3}\d{1,4}$/i.test(clean)) {
            const addr = parseCellAddress(clean);
            if (!addr) throw new Error("#REF!");
            const v = evaluateCell(addr.rowIdx, addr.colIdx, new Set(visiting));
            if (v.valueType === "error") throw new Error(v.error || "#VALUE!");
            return v.computed ?? v.raw ?? 0;
          }

          // Replace inline cell references with numeric values and evaluate safely without eval()
          const expanded = clean.replace(/\b([A-Z]{1,3}\d{1,4})\b/gi, (ref) => {
            const addr = parseCellAddress(ref);
            if (!addr) throw new Error("#REF!");
            const v = evaluateCell(addr.rowIdx, addr.colIdx, new Set(visiting));
            if (v.valueType === "error") throw new Error(v.error || "#VALUE!");
            const n = Number(v.computed ?? v.raw ?? 0);
            if (!Number.isFinite(n)) throw new Error("#VALUE!");
            return String(n);
          });
          if (!Number.isFinite(Number(expanded))) {
            return safeEvaluateMathExpression(expanded);
          }
          return Number(expanded);
        };

        const computed = evalSub(cell.formula.slice(1));
        const resCell: SpreadsheetCellValue = {
          ...cell,
          computed,
          valueType: "formula",
        };
        cache.set(key, resCell);
        return resCell;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "#VALUE!";
        const errCell: SpreadsheetCellValue = {
          raw: cell.formula,
          formula: cell.formula,
          computed: msg,
          valueType: "error",
          error: msg,
        };
        cache.set(key, errCell);
        return errCell;
      }
    };

    for (let r = 0; r < evaluatedRows.length; r++) {
      for (let c = 0; c < cols.length; c++) {
        evaluatedRows[r][cols[c].key] = evaluateCell(r, c, new Set());
      }
    }

    return {
      ...sheet,
      columns: cols,
      rows: evaluatedRows,
    };
  });

  return {
    ...workbook,
    sheets: nextSheets,
  };
}

export function importCsvToWorkbook(csvText: string, title = "Imported CSV Workbook"): SpreadsheetWorkbookModel {
  const parsed = Papa.parse<string[]>(csvText.trim(), { skipEmptyLines: true });
  const matrix = parsed.data.slice(0, MAX_ROWS + 1);
  if (matrix.length === 0) {
    return {
      title,
      activeSheetId: "sheet_1",
      sheets: [{ id: "sheet_1", name: "Data", freezeHeader: true, columns: [], rows: [] }],
    };
  }
  const headers = matrix[0].slice(0, MAX_COLS);
  const columns = headers.map((h, idx) => ({
    key: `col_${idx}`,
    label: String(h || `Column ${idx + 1}`).slice(0, 80),
    width: 18,
  }));
  const rows = matrix.slice(1).map((rowArr) => {
    const rec: Record<string, SpreadsheetCellValue> = {};
    for (let c = 0; c < columns.length; c++) {
      const raw = rowArr[c] ?? "";
      const trimmed = typeof raw === "string" ? raw.trim() : "";
      const asNum = trimmed !== "" && Number.isFinite(Number(trimmed)) ? Number(trimmed) : null;
      const looksFormula = /^[=+\-@]/.test(trimmed);
      // Imported untrusted CSV cells starting with '=' stay plain text!
      rec[columns[c].key] = {
        raw: asNum !== null ? asNum : String(raw),
        computed: asNum !== null ? asNum : String(raw),
        valueType: asNum !== null ? "number" : "string",
        ...(looksFormula ? { isUntrustedImport: true } : {}),
      };
    }
    return rec;
  });

  return {
    title,
    activeSheetId: "sheet_1",
    sheets: [{ id: "sheet_1", name: "Data", freezeHeader: true, columns, rows }],
  };
}

export function exportWorkbookToCsv(workbook: SpreadsheetWorkbookModel, sheetId?: string): string {
  const evaluated = evaluateWorkbookFormulas(workbook);
  const sheet =
    evaluated.sheets.find((s) => s.id === sheetId) ?? evaluated.sheets[0];
  if (!sheet) return "";
  const headerLine = sheet.columns.map((c) => sanitizeCsvCell(c.label)).join(",");
  const lines = sheet.rows.map((row) =>
    sheet.columns
      .map((c) => {
        const cell = row[c.key];
        const val = cell?.computed ?? cell?.raw ?? "";
        return sanitizeCsvCell(val);
      })
      .join(",")
  );
  return [headerLine, ...lines].join("\r\n");
}

export function summarizeSpreadsheetSheet(sheet: SpreadsheetWorkbookModel["sheets"][number]): {
  rowCount: number;
  columnCount: number;
  formulaCount: number;
  errorCount: number;
  numericTotals: Record<string, number>;
} {
  let formulaCount = 0;
  let errorCount = 0;
  const numericTotals: Record<string, number> = {};

  for (const col of sheet.columns) {
    let sum = 0;
    let hasNumeric = false;
    for (const row of sheet.rows) {
      const cell = row[col.key];
      if (!cell) continue;
      if (cell.formula) formulaCount++;
      if (cell.valueType === "error") errorCount++;
      const num = typeof cell.computed === "number" ? cell.computed : Number(cell.computed);
      if (cell.valueType !== "error" && Number.isFinite(num) && (typeof cell.computed === "number" || typeof cell.raw === "number")) {
        sum += num;
        hasNumeric = true;
      }
    }
    if (hasNumeric) {
      numericTotals[col.label] = Math.round(sum * 10000) / 10000;
    }
  }

  return {
    rowCount: sheet.rows.length,
    columnCount: sheet.columns.length,
    formulaCount,
    errorCount,
    numericTotals,
  };
}
