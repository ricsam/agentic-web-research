import { parentPort } from "node:worker_threads";
import { htmlToMarkdown } from "./markdown";

// One of PageConverter's threads.

export type PageToConvert = { html: string; url: string; title?: string };
export type ConvertedPage = ReturnType<typeof htmlToMarkdown>;
export type ConversionResult = { page: ConvertedPage } | { error: string };

function convert({ html, url, title }: PageToConvert): ConversionResult {
  try {
    return { page: htmlToMarkdown(html, url, title) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

parentPort?.on("message", (page: PageToConvert) => {
  parentPort?.postMessage(convert(page));
});
