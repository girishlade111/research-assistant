export interface ParsedFile {
  fileName: string;
  fileType: string;
  content: string;
}

export async function parseFile(file: File): Promise<ParsedFile> {
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  let content = "";

  if (extension === "pdf") {
    content = await parsePDF(file);
  } else if (["doc", "docx"].includes(extension)) {
    content = await parseWord(file);
  } else if (extension === "csv") {
    content = await parseCSV(file);
  } else if (["txt", "md", "json"].includes(extension)) {
    content = await parseText(file);
  } else if (["png", "jpg", "jpeg"].includes(extension)) {
    content = await parseImageOCR(file);
  } else {
    throw new Error(`Unsupported file type: ${extension}`);
  }

  return {
    fileName: file.name,
    fileType: file.type || extension,
    content: content.trim(),
  };
}

async function parsePDF(file: File): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: arrayBuffer,
    isEvalSupported: false,
  }).promise;
  let text = "";

  const maxPages = Math.min(pdf.numPages, 60);
  for (let i = 1; i <= maxPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pageText = textContent.items.map((item: any) => item.str).join(" ").trim();
    if (pageText) {
      text += `[Page ${i}] ${pageText}\n`;
    }
  }

  return text;
}

async function parseWord(file: File): Promise<string> {
  const mammothModule = await import("mammoth");
  const mammoth = mammothModule.default || mammothModule;
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value;
}

async function parseCSV(file: File): Promise<string> {
  const PapaModule = await import("papaparse");
  const Papa = PapaModule.default || PapaModule;
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      complete: (results: any) => {
        const rows = results.data as string[][];
        const text = rows.map((row: string[]) => row.join(", ")).join("\n");
        resolve(text);
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      error: (error: any) => {
        reject(error);
      },
    });
  });
}

async function parseText(file: File): Promise<string> {
  return await file.text();
}

async function parseImageOCR(file: File): Promise<string> {
  const TesseractModule = await import("tesseract.js");
  const Tesseract = TesseractModule.default || TesseractModule;
  const url = URL.createObjectURL(file);
  try {
    const result = await Tesseract.recognize(url, "eng");
    return result.data.text;
  } finally {
    URL.revokeObjectURL(url);
  }
}
