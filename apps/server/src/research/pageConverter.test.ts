import { afterEach, describe, expect, test } from "bun:test";
import { PageConverter } from "./pageConverter";
import { PageLimitError } from "./pageLimitError";

const url = "https://example.com/guide";
const small = {
  url,
  html: "<main><h1>Small page</h1><p>A page with a few words that is converted at once.</p></main>"
};
// Takes about a second.
const large = {
  url,
  html: `<main><h1>Large page</h1>${Array.from(
    { length: 3_000 },
    (_, index) => `<p>Paragraph <a href="/${index}">${index}</a></p>`
  ).join("")}</main>`
};

let converter: PageConverter;
afterEach(() => converter.close());

describe("PageConverter", () => {
  test("converts pages, one after the other and at the same time", async () => {
    converter = new PageConverter();
    const first = await converter.convert(small);
    expect(first).toMatchObject({ title: "Small page", cut: false });
    expect(first.markdown).toContain("converted at once");

    const pages = await Promise.all(Array.from({ length: 5 }, () => converter.convert(small)));
    for (const page of pages) expect(page).toEqual(first);
  });

  test("keeps nothing else waiting while it converts a large page", async () => {
    converter = new PageConverter();
    let longestPause = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      longestPause = Math.max(longestPause, performance.now() - last);
      last = performance.now();
    }, 5);
    const started = performance.now();
    const page = await converter.convert(large);
    const took = performance.now() - started;
    clearInterval(timer);

    expect(page.title).toBe("Large page");
    expect(took).toBeGreaterThan(200);
    expect(longestPause).toBeLessThan(took / 2);
  });

  test("gives up a page that takes too long, and converts the next one", async () => {
    converter = new PageConverter({ threads: 1, timeoutMs: 3_000 });
    const nested = { url, html: `<main>${"<div>".repeat(20_000)}<p>Deep words</p></main>` };
    const [slow, next] = await Promise.allSettled([
      converter.convert(nested),
      converter.convert(small)
    ]);

    expect(slow).toMatchObject({ status: "rejected", reason: { code: "PAGE_LIMIT_EXCEEDED" } });
    expect((slow as PromiseRejectedResult).reason).toBeInstanceOf(PageLimitError);
    expect(next).toMatchObject({ status: "fulfilled", value: { title: "Small page" } });
  }, 20_000);

  test("stops when nobody waits for the page any more", async () => {
    converter = new PageConverter({ threads: 1 });
    const running = new AbortController();
    const waiting = new AbortController();
    const reason = new Error("Client disconnected");
    const first = converter.convert(large, running.signal);
    const second = converter.convert(large, waiting.signal);
    const third = converter.convert(small);

    waiting.abort(reason);
    await expect(second).rejects.toBe(reason);
    running.abort(reason);
    await expect(first).rejects.toBe(reason);
    expect((await third).title).toBe("Small page");
    await expect(converter.convert(small, running.signal)).rejects.toBe(reason);
  });

  test("passes on why a page can't be converted", async () => {
    converter = new PageConverter({ threads: 1 });
    const navigation = { url, html: '<nav><a href="/">Home</a></nav>' };

    await expect(converter.convert(navigation)).rejects.toThrow("meaningful readable article content");
    expect((await converter.convert(small)).title).toBe("Small page");
  });
});
