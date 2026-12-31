/**
 * Renders one PDF page to a JPEG so phones can show it in memory.
 * The device never runs PDF content and never writes the document to storage.
 * Parsing happens in a short-lived worker with a time limit.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { AppError } from "../../lib/errors.js";

const TIMEOUT_MS = 15_000;
const MAX_ACTIVE = 2;
const MAX_WAITING = 8;
const MAX_PAGES = 30;

const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const pdfjs = await import(workerData.lib);
  const task = pdfjs.getDocument({
    data: new Uint8Array(workerData.bytes),
    isEvalSupported: false,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: workerData.fonts,
    cMapUrl: workerData.cmaps,
    cMapPacked: true,
    maxImageSize: 40_000_000,
    verbosity: 0
  });
  const doc = await task.promise;
  const pages = Math.min(doc.numPages, workerData.maxPages);
  const number = Math.min(Math.max(1, workerData.page), pages);
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(1400 / base.width, 2400 / base.height, 4);
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.ceil(viewport.width));
  const height = Math.max(1, Math.ceil(viewport.height));
  const { canvas, context } = doc.canvasFactory.create(width, height);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  await page.render({ canvasContext: context, viewport }).promise;
  parentPort.postMessage({ ok: true, page: number, pages, width, height, jpeg: canvas.toBuffer("image/jpeg", 80).toString("base64") });
})().catch(() => parentPort.postMessage({ ok: false }));
`;

type Rendered = { ok: true; page: number; pages: number; width: number; height: number; jpeg: string };

let active = 0;
const waiting: Array<() => void> = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (active >= MAX_ACTIVE) {
    if (waiting.length >= MAX_WAITING) throw new AppError("Documents are busy. Try again in a moment.", 503, "PREVIEW_BUSY");
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else active += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

function render(bytes: Buffer, page: number): Promise<Rendered | null> {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const folder = (name: string) => `${join(root, name).replace(/\\/g, "/")}/`;
  return new Promise((resolve) => {
    const worker = new Worker(WORKER, {
      eval: true,
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 192 },
      workerData: {
        lib: pathToFileURL(join(root, "legacy/build/pdf.mjs")).href,
        fonts: folder("standard_fonts"),
        cmaps: folder("cmaps"),
        bytes,
        page,
        maxPages: MAX_PAGES
      }
    });
    const done = (value: Rendered | null) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), TIMEOUT_MS);
    worker.once("message", (message: Rendered | { ok: false }) => done(message.ok ? message : null));
    worker.once("error", () => done(null));
    worker.once("exit", () => done(null));
  });
}

export async function renderPdfPage(bytes: Buffer, page: number) {
  const result = await slot(() => render(bytes, page));
  if (!result) throw new AppError("This PDF can't be previewed. Open it on the DUTS website.", 422, "PREVIEW_UNAVAILABLE");
  return { page: result.page, pages: result.pages, width: result.width, height: result.height, dataUrl: `data:image/jpeg;base64,${result.jpeg}` };
}
