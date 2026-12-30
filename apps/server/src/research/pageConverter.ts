import { Worker } from "node:worker_threads";
import { Semaphore } from "../utils/semaphore";
import type { ConversionResult, ConvertedPage, PageToConvert } from "./markdownWorker";
import { PageLimitError } from "./pageLimitError";

type PageConverterOptions = {
  /** How many pages are converted at a time. Each keeps a processor busy. */
  threads?: number;
  /** A page that takes longer counts as too large. */
  timeoutMs?: number;
};

/** A thread keeps most of the memory that its largest page took, so it ends
 * after a page with more HTML than this. */
const maxReusableHtmlChars = 200_000;

/** Turns pages into Markdown in threads of their own. A large page takes
 * seconds of a processor, and nobody else's request may wait for it. */
export class PageConverter {
  private readonly slots: Semaphore;
  private readonly timeoutMs: number;
  private readonly idle: Worker[] = [];
  private closed = false;

  constructor({ threads = 2, timeoutMs = 10_000 }: PageConverterOptions = {}) {
    this.slots = new Semaphore(threads);
    this.timeoutMs = timeoutMs;
  }

  convert(page: PageToConvert, signal?: AbortSignal): Promise<ConvertedPage> {
    return this.slots.run(() => this.convertInThread(page, signal), signal);
  }

  close() {
    this.closed = true;
    for (const thread of this.idle.splice(0)) void thread.terminate();
  }

  private convertInThread(page: PageToConvert, signal?: AbortSignal) {
    const thread = this.idle.pop() ?? startThread();
    return new Promise<ConvertedPage>((resolve, reject) => {
      const finish = (reusable: boolean) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        thread.off("message", onMessage).off("error", fail).off("exit", onExit);
        if (reusable && !this.closed) this.idle.push(thread);
        else void thread.terminate();
      };
      const fail = (error: Error) => {
        finish(false);
        reject(error);
      };
      const onAbort = () => {
        fail(signal?.reason instanceof Error ? signal.reason : new Error("Page conversion aborted"));
      };
      const onExit = () => fail(new Error("Page conversion ended unexpectedly"));
      const onMessage = (result: ConversionResult) => {
        finish(page.html.length <= maxReusableHtmlChars);
        if ("page" in result) resolve(result.page);
        else reject(new Error(result.error));
      };
      const timer = setTimeout(() => fail(new PageLimitError()), this.timeoutMs);

      signal?.addEventListener("abort", onAbort, { once: true });
      thread.on("message", onMessage).on("error", fail).on("exit", onExit);
      thread.postMessage(page);
    });
  }
}

function startThread() {
  const thread = new Worker(new URL("./markdownWorker.ts", import.meta.url));
  // A waiting thread doesn't keep the process from ending.
  thread.unref();
  // Nor does one that was given up end it with a late error.
  thread.on("error", () => undefined);
  return thread;
}
