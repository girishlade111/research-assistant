import { parentPort, workerData } from "node:worker_threads";

async function run() {
  const { buffer, maxPages } = workerData;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  try {
    const totalPages = pdf.numPages;
    const pagesToRead = Math.min(totalPages, maxPages);
    const pageTexts = [];

    let metaTitle = "";
    let metaAuthor;
    let metaDate;

    try {
      const meta = await pdf.getMetadata();
      const info = meta?.info ?? {};
      if (typeof info.Title === "string" && info.Title.trim().length > 2) {
        metaTitle = info.Title.trim();
      }
      if (typeof info.Author === "string" && info.Author.trim().length > 1) {
        metaAuthor = info.Author.trim();
      }
      if (typeof info.CreationDate === "string" && info.CreationDate.length >= 6) {
        const m = info.CreationDate.match(/D:(\d{4})(\d{2})?(\d{2})?/);
        if (m) {
          metaDate = [m[1], m[2], m[3]].filter(Boolean).join("-");
        }
      }
    } catch {
      // metadata optional
    }

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rawPageText = textContent.items
        .map((item) => (typeof item?.str === "string" ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (rawPageText.length > 0) {
        pageTexts.push({ page: pageNum, text: rawPageText });
      }
    }

    parentPort?.postMessage({
      ok: true,
      totalPages,
      pageTexts,
      metaTitle,
      metaAuthor,
      metaDate,
    });
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

run().catch((err) => {
  parentPort?.postMessage({
    ok: false,
    error: err instanceof Error ? err.message : String(err),
  });
});
