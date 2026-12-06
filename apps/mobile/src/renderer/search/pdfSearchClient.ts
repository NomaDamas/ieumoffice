/**
 * Serialized Android PDF text extraction client for multi-document folder search.
 *
 * Uses the dedicated `pdfSearchWorker.ts` (`pdfium.wasm`) over raw binary IPC (`ArrayBuffer`,
 * zero base64) for standard PDFs, and falls back to `PDF.js` `PDFDataRangeTransport` streaming
 * 256 KB ranges via `readPendingPdfRange` when a PDF is large or causes a worker OOM.
 */
import type { MobileClient } from '@genoffice/mobile-bridge/transport'
import {
  readPendingPdfBytes,
  readPendingPdfRange,
  submitPendingPdfPages,
  type PdfExtractedPagePayload,
  type PendingPdfExtract,
  type SubmitPdfPagesPayload,
} from '@genoffice/mobile-bridge/search'
import type { PdfWorkerRequest, PdfWorkerResponse } from './pdfSearchWorker'

/** Above this size, prefer PDF.js range streaming so Android WebView does not buffer the full file. */
const RANGE_STREAM_THRESHOLD_BYTES = 32 * 1024 * 1024
const RANGE_CHUNK_SIZE = 256 * 1024

interface PdfWorkerLike {
  postMessage(message: PdfWorkerRequest, transfer: Transferable[]): void
  addEventListener(type: 'message', listener: (ev: MessageEvent<PdfWorkerResponse>) => void): void
  addEventListener(type: 'error' | 'messageerror', listener: () => void): void
  removeEventListener(type: 'message', listener: (ev: MessageEvent<PdfWorkerResponse>) => void): void
  removeEventListener(type: 'error' | 'messageerror', listener: () => void): void
  terminate(): void
}

function createDefaultWorker(): PdfWorkerLike {
  return new Worker(new URL('./pdfSearchWorker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as PdfWorkerLike
}

async function extractViaPdfJsRange(
  client: MobileClient,
  jobId: string,
  docId: string,
  sizeBytes: number,
  isCancelled: () => boolean,
): Promise<Pick<SubmitPdfPagesPayload, 'status' | 'pages'>> {
  const { getDocument, PDFDataRangeTransport } = await import('../editors/pdf/view/pdfjs')

  class MobileRangeTransport extends PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number): void {
      if (isCancelled()) return
      const length = Math.max(1, end - begin)
      void readPendingPdfRange(client, jobId, docId, begin, length)
        .then((chunk) => {
          this.onDataRange(begin, chunk)
        })
        .catch(() => {
          this.onDataRange(begin, new Uint8Array(0))
        })
    }
  }

  const transport = new MobileRangeTransport(sizeBytes, null)
  const task = getDocument({
    range: transport,
    rangeChunkSize: RANGE_CHUNK_SIZE,
    disableAutoFetch: true,
    disableStream: true,
  })
  try {
    const proxy = await task.promise
    try {
      const pages: PdfExtractedPagePayload[] = []
      for (let p = 1; p <= proxy.numPages; p++) {
        if (isCancelled()) {
          return { status: 'read_error', pages: [] }
        }
        const page = await proxy.getPage(p)
        try {
          const tc = await page.getTextContent()
          const parts: string[] = []
          for (const item of tc.items) {
            if ('str' in item && typeof item.str === 'string') {
              parts.push(item.str)
              if ('hasEOL' in item && item.hasEOL) parts.push('\n')
            }
          }
          const text = parts.join('').trim()
          pages.push({ page: p, text, hasTextLayer: text.length > 0 })
        } finally {
          page.cleanup()
        }
      }
      const anyText = pages.some((p) => p.hasTextLayer)
      return { status: anyText ? 'ok' : 'scanned', pages }
    } finally {
      await task.destroy()
    }
  } catch (err) {
    void task.destroy()
    const name = (err as { name?: string } | null)?.name ?? ''
    if (name === 'PasswordException') {
      return { status: 'encrypted', pages: [] }
    }
    return { status: 'corrupt', pages: [] }
  }
}

export class PdfSearchQueue {
  private worker: PdfWorkerLike | null = null
  private reqId = 0
  private queue: PendingPdfExtract[] = []
  private running = false
  private activeJobId: string | null = null
  private activeCancelToken = 0
  private readonly createWorker: () => PdfWorkerLike

  constructor(
    private readonly client: MobileClient,
    options?: { createWorker?: () => PdfWorkerLike },
  ) {
    this.createWorker = options?.createWorker ?? createDefaultWorker
  }

  enqueue(pdf: PendingPdfExtract): void {
    if (this.activeJobId !== pdf.jobId) {
      this.resetForJob(pdf.jobId)
    }
    this.queue.push(pdf)
    if (!this.running) {
      void this.drain()
    }
  }

  cancel(jobId?: string): void {
    if (jobId && this.activeJobId && this.activeJobId !== jobId) return
    this.activeCancelToken += 1
    this.queue = []
    this.recycleWorker()
  }

  dispose(): void {
    this.cancel()
    this.activeJobId = null
  }

  private resetForJob(jobId: string): void {
    this.activeJobId = jobId
    this.activeCancelToken += 1
    this.queue = []
  }

  private recycleWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate()
      } catch {
        // ignore termination error
      }
      this.worker = null
    }
  }

  private runInWorker(buffer: ArrayBuffer, token: number): Promise<PdfWorkerResponse> {
    return new Promise((resolve) => {
      if (token !== this.activeCancelToken) {
        resolve({ id: 0, status: 'oom', pages: [] })
        return
      }
      if (!this.worker) {
        this.worker = this.createWorker()
      }
      const w = this.worker
      const id = ++this.reqId
      let settled = false
      const finish = (resp: PdfWorkerResponse) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        w.removeEventListener('message', onMessage)
        w.removeEventListener('error', onError)
        w.removeEventListener('messageerror', onError)
        resolve(resp)
      }
      const timer = setTimeout(() => {
        this.recycleWorker()
        finish({ id, status: 'oom', pages: [] })
      }, 25_000)
      const onMessage = (ev: MessageEvent<PdfWorkerResponse>) => {
        if (ev.data.id !== id) return
        finish(ev.data)
      }
      const onError = () => {
        this.recycleWorker()
        finish({ id, status: 'oom', pages: [] })
      }
      w.addEventListener('message', onMessage)
      w.addEventListener('error', onError)
      w.addEventListener('messageerror', onError)
      try {
        w.postMessage({ id, buffer }, [buffer])
      } catch {
        this.recycleWorker()
        finish({ id, status: 'oom', pages: [] })
      }
    })
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift()!
        const token = this.activeCancelToken
        const isCancelled = () => token !== this.activeCancelToken
        if (isCancelled()) continue

        const outcome = await this.extractOne(next, token, isCancelled)
        if (isCancelled()) continue

        try {
          await submitPendingPdfPages(this.client, {
            jobId: next.jobId,
            docId: next.docId,
            status: outcome.status,
            pages: outcome.pages,
          })
        } catch {
          // Job may have been cancelled or expired on Rust side.
        }
      }
    } finally {
      this.running = false
    }
  }

  private async extractOne(
    pdf: PendingPdfExtract,
    token: number,
    isCancelled: () => boolean,
  ): Promise<Pick<SubmitPdfPagesPayload, 'status' | 'pages'>> {
    // Very large PDFs stream in 256 KB ranges directly through PDF.js.
    if (typeof pdf.sizeBytes === 'number' && pdf.sizeBytes >= RANGE_STREAM_THRESHOLD_BYTES) {
      return extractViaPdfJsRange(this.client, pdf.jobId, pdf.docId, pdf.sizeBytes, isCancelled)
    }

    let bytes: Uint8Array
    try {
      bytes = await readPendingPdfBytes(this.client, pdf.jobId, pdf.docId)
    } catch {
      return { status: 'read_error', pages: [] }
    }
    if (isCancelled()) return { status: 'read_error', pages: [] }
    if (bytes.byteLength === 0) return { status: 'corrupt', pages: [] }

    const sizeBytes = bytes.byteLength
    const transferable =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : bytes.slice().buffer

    const resp = await this.runInWorker(transferable, token)
    if (isCancelled()) return { status: 'read_error', pages: [] }

    if (resp.status === 'oom') {
      // Recycle the worker and fall back to range-streaming PDF.js.
      this.recycleWorker()
      return extractViaPdfJsRange(this.client, pdf.jobId, pdf.docId, sizeBytes, isCancelled)
    }
    return { status: resp.status, pages: resp.pages }
  }
}
