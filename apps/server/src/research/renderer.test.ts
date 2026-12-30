import { describe, expect, test } from "bun:test";
import type { Browser } from "playwright";
import { WebRenderer } from "./renderer";
import { PageAccessError } from "./pageAccessError";
import { PageConverter } from "./pageConverter";
import { PageLimitError } from "./pageLimitError";
import { UnsafeUrlError } from "./urlSafety";

// Instance-local doubles keep fallback tests independent of installed Chromium.
function internals(renderer: WebRenderer) {
  return renderer as unknown as {
    browser: () => Promise<Browser>;
    renderWithBrowser: WebRenderer["render"];
    renderWithFetch: WebRenderer["render"];
  };
}

const options = { timeoutMs: 5000, allowPrivateNetworks: true };
const readableHtml = "<main><h1>Readable page</h1><p>This article contains meaningful readable content, even when served with an error status.</p></main>";

// A browser whose page is loaded and answers `evaluate` as told.
function browserWithPage(evaluate: () => Promise<unknown>) {
  const state = { closed: false, crash: () => {} };
  const context = {
    route: async () => {},
    newPage: async () => ({
      once: (_event: "crash", listener: () => void) => { state.crash = listener; },
      goto: async () => ({ ok: () => true, status: () => 200 }),
      waitForLoadState: async () => {},
      locator: () => ({ waitFor: async () => {} }),
      url: () => "https://example.com/final",
      evaluate
    }),
    close: async () => { state.closed = true; }
  };
  return { state, browser: { newContext: async () => context } as unknown as Browser };
}

describe("WebRenderer", () => {
  test.each([401, 403, 404, 429, 500, 503])("preserves fallback HTTP %i after browser extraction fails", async (status) => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response(readableHtml, { status, headers: { "content-type": "text/html" } })
    });
    const renderer = new WebRenderer(true);
    const browserError = new Error("Page did not contain meaningful readable article content after rendering");
    internals(renderer).renderWithBrowser = async () => { throw browserError; };
    try {
      const error = await renderer.render(server.url.toString(), options).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(PageAccessError);
      expect(error).toMatchObject({ code: "PAGE_ACCESS_ERROR", upstreamStatus: status });
      expect((error as Error).message).toContain(`HTTP ${status}`);
      expect((error as Error).cause).toBeInstanceOf(AggregateError);
      expect(((error as Error).cause as AggregateError).errors[0]).toBe(browserError);
    } finally {
      await renderer.close();
      await server.stop(true);
    }
  });

  test.each([403, 404])("rejects browser navigation HTTP %i before extracting a readable error page", async (status) => {
    const renderer = new WebRenderer(true);
    let extracted = false;
    let closed = false;
    const context = {
      route: async () => {},
      newPage: async () => ({
        once: () => {},
        goto: async () => ({ ok: () => false, status: () => status }),
        waitForLoadState: async () => {},
        locator: () => ({ waitFor: async () => {} }),
        url: () => "https://example.com/",
        title: async () => "Error page",
        evaluate: async () => { extracted = true; throw new Error("Must not extract error pages"); }
      }),
      close: async () => { closed = true; }
    };
    internals(renderer).browser = async () => ({ newContext: async () => context }) as unknown as Browser;
    // A generic fallback failure must not hide the browser's HTTP status.
    internals(renderer).renderWithFetch = async () => { throw new Error("fetch connection failed"); };
    const error = await renderer.render("https://example.com/", options).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(PageAccessError);
    expect(error).toMatchObject({ upstreamStatus: status });
    expect(extracted).toBe(false);
    expect(closed).toBe(true);
  });

  test("prefers the fallback HTTP status when both attempts have HTTP failures", async () => {
    const renderer = new WebRenderer(true);
    internals(renderer).renderWithBrowser = async () => { throw new PageAccessError(403); };
    internals(renderer).renderWithFetch = async () => { throw new PageAccessError(404); };
    await expect(renderer.render("https://example.com/", options)).rejects.toMatchObject({
      code: "PAGE_ACCESS_ERROR", upstreamStatus: 404
    });
  });

  test.each(["browser", "fallback"])("URL-safety errors from the %s take precedence over page-access errors", async (source) => {
    const unsafeFallback = source === "fallback";
    const renderer = new WebRenderer(true);
    const unsafeError = new UnsafeUrlError("Private network URLs are disabled");
    internals(renderer).renderWithBrowser = async () => { throw unsafeFallback ? new PageAccessError(403) : unsafeError; };
    internals(renderer).renderWithFetch = async () => { throw unsafeFallback ? unsafeError : new PageAccessError(404); };
    await expect(renderer.render("https://example.com/", options)).rejects.toBe(unsafeError);
  });

  test("keeps unexpected failures unclassified", async () => {
    const renderer = new WebRenderer(true);
    internals(renderer).renderWithBrowser = async () => { throw new Error("browser failure"); };
    internals(renderer).renderWithFetch = async () => { throw new Error("fetch failure"); };
    const error = await renderer.render("https://example.com/", options).catch((error: unknown) => error);
    expect(error).not.toBeInstanceOf(PageAccessError);
    expect((error as Error).message).toBe("browser failure; fallback fetch also failed: fetch failure");
  });

  test("preserves the final upstream HTTP status after a redirect", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => new URL(request.url).pathname === "/"
        ? new Response(null, { status: 302, headers: { location: "/missing" } })
        : new Response("Not found", { status: 404 })
    });
    const renderer = new WebRenderer(true);
    internals(renderer).renderWithBrowser = async () => { throw new Error("browser failure"); };
    try {
      await expect(renderer.render(server.url.toString(), options)).rejects.toMatchObject({
        code: "PAGE_ACCESS_ERROR", upstreamStatus: 404
      });
    } finally {
      await renderer.close();
      await server.stop(true);
    }
  });

  test("allows a successful fallback after a browser HTTP failure", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response(readableHtml, { headers: { "content-type": "text/html" } })
    });
    const renderer = new WebRenderer(true);
    internals(renderer).renderWithBrowser = async () => { throw new PageAccessError(403); };
    try {
      const result = await renderer.render(server.url.toString(), options);
      expect(result.title).toBe("Readable page");
      expect(result.markdown).toContain("meaningful readable content");
    } finally {
      await renderer.close();
      await server.stop(true);
    }
  });

  test("falls back to plain HTML fetch when Chromium cannot render a page", async () => {
    const html = `<!doctype html>
      <html>
        <head><title>Fallback document</title></head>
        <body>
          <main>
            <h1>Fallback document</h1>
            <p>This page was fetched without a browser.</p>
            <a href="/next">Next page</a>
          </main>
        </body>
      </html>`;
    const server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
    });

    try {
      const renderer = new WebRenderer(true);
      // Exercise the production fallback path without depending on local Chromium libraries.
      (renderer as unknown as { renderWithBrowser: () => Promise<never> }).renderWithBrowser = async () => {
        throw new Error("forced browser failure");
      };

      const result = await renderer.render(server.url.toString(), {
        timeoutMs: 5000,
        allowPrivateNetworks: true
      });

      expect(result.title).toBe("Fallback document");
      expect(result.markdown).toContain("This page was fetched without a browser.");
      expect(result.links).toContainEqual({ title: "Next page", url: new URL("/next", server.url).toString() });
      await renderer.close();
    } finally {
      await server.stop();
    }
  });

  test("closes the page before it converts what the page handed over", async () => {
    const { browser, state } = browserWithPage(async () => ({
      html: "<main><h1>From the browser</h1><p>The start of a page that goes on.</p></main>",
      title: "From the browser",
      metrics: { textLength: 5000, linkTextLength: 0, paragraphCount: 1, headingCount: 1 },
      cut: true
    }));
    let closedBefore = false;
    const converter = new PageConverter();
    const convert = converter.convert.bind(converter);
    converter.convert = (page, signal) => {
      closedBefore = state.closed;
      return convert(page, signal);
    };
    const renderer = new WebRenderer(true, { converter });
    internals(renderer).browser = async () => browser;
    try {
      expect(await renderer.render("https://example.com/", options)).toEqual({
        url: "https://example.com/",
        finalUrl: "https://example.com/final",
        title: "From the browser",
        markdown: "# From the browser\n\nThe start of a page that goes on.",
        links: [],
        cut: true
      });
      expect(closedBefore).toBe(true);
    } finally {
      await renderer.close();
    }
  });

  test("falls back when a page's own scripts keep it from answering", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response(readableHtml, { headers: { "content-type": "text/html" } })
    });
    const { browser, state } = browserWithPage(() => new Promise(() => undefined));
    const renderer = new WebRenderer(true, { extractionTimeoutMs: 50 });
    internals(renderer).browser = async () => browser;
    try {
      const result = await renderer.render(server.url.toString(), options);
      expect(result.title).toBe("Readable page");
      expect(state.closed).toBe(true);

      internals(renderer).renderWithFetch = async () => { throw new Error("no readable content"); };
      await expect(renderer.render(server.url.toString(), options)).rejects.toBeInstanceOf(PageLimitError);
    } finally {
      await renderer.close();
      await server.stop(true);
    }
  });

  test("falls back at once when a page loses its process", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response(readableHtml, { headers: { "content-type": "text/html" } })
    });
    const { browser, state } = browserWithPage(() => {
      state.crash();
      return new Promise(() => undefined);
    });
    const renderer = new WebRenderer(true);
    internals(renderer).browser = async () => browser;
    try {
      const result = await renderer.render(server.url.toString(), options);
      expect(result.title).toBe("Readable page");
      expect(state.closed).toBe(true);
    } finally {
      await renderer.close();
      await server.stop(true);
    }
  });

  test("reads only the start of a response that never ends", async () => {
    let sent = 0;
    let cancelled = false;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => {
        const paragraph = new TextEncoder().encode(`<p>${"Words that go on. ".repeat(500)}</p>`);
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(new TextEncoder().encode("<main><h1>Endless</h1>")),
          pull: async (controller) => {
            sent += paragraph.length;
            controller.enqueue(paragraph);
            await Bun.sleep(0);
          },
          cancel: () => { cancelled = true; }
        });
        return new Response(body, { headers: { "content-type": "text/html" } });
      }
    });
    const renderer = new WebRenderer(true);
    internals(renderer).renderWithBrowser = async () => { throw new Error("browser failure"); };
    try {
      const result = await renderer.render(server.url.toString(), options);
      expect(result.title).toBe("Endless");
      expect(result.cut).toBe(true);
      expect(sent).toBeGreaterThan(2_000_000);
      for (let waited = 0; !cancelled && waited < 2_000; waited += 20) await Bun.sleep(20);
      expect(cancelled).toBe(true);
    } finally {
      await renderer.close();
      await server.stop(true);
    }
  });
});
