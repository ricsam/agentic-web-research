import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import {
  selectBrowserContent,
  type BrowserContent,
  type BrowserContentLimits
} from "./browserContent";
import {
  htmlToMarkdown,
  maxPageElements,
  maxPageTextChars
} from "./markdown";

const limits: BrowserContentLimits = {
  maxTextChars: maxPageTextChars,
  maxElements: maxPageElements,
  maxAttributeChars: 10_000
};

// Like Playwright, which hands the page only the text of the function.
function selectInPage(html: string, changes: Partial<BrowserContentLimits> = {}) {
  const { window } = new JSDOM(html, {
    url: "https://example.com/guide",
    runScripts: "outside-only"
  });
  try {
    return window.eval(
      `(${selectBrowserContent})(${JSON.stringify({ ...limits, ...changes })})`
    ) as BrowserContent | null;
  } finally {
    window.close();
  }
}

function article(paragraphs: number) {
  const text = "Some words of a paragraph that goes on for a while. ".repeat(10);
  return Array.from(
    { length: paragraphs },
    (_, index) => `<p>Paragraph ${index} <a href="/part/${index}">link</a> ${text}</p>`
  ).join("\n");
}

function page(content: string) {
  return `<!doctype html><html><head><title>Guide</title></head><body>
    <nav><a href="/">Home</a></nav>
    <main><h1>The guide</h1><nav>Contents</nav>${content}</main>
    <footer>About us</footer>
  </body></html>`;
}

describe("selectBrowserContent", () => {
  test("hands over the main content without navigation", () => {
    const content = selectInPage(page(article(3)));

    expect(content).toMatchObject({ title: "The guide", cut: false });
    expect(content?.html).toStartWith("<main><h1>The guide</h1>");
    expect(content?.html).toContain("Paragraph 2");
    expect(content?.html).not.toContain("Contents");
    expect(content?.html).not.toContain("About us");
  });

  test("hands over only the start of a long page", () => {
    const html = page(article(1_000));
    const content = selectInPage(html);

    expect(content?.cut).toBe(true);
    expect(content?.html).toContain("Paragraph 100 ");
    expect(content?.html).not.toContain("Paragraph 900 ");
    expect(content?.html.length).toBeLessThan(html.length / 3);
    // The whole page decides whether there is something to read.
    expect(content?.metrics.paragraphCount).toBe(1_000);
  });

  test("changes nothing of what a reader gets of a long page", () => {
    const html = page(article(1_000));
    const url = "https://example.com/guide";
    const content = selectInPage(html);

    const fromBrowser = htmlToMarkdown(content!.html, url, content!.title);
    const fromSource = htmlToMarkdown(html, url);
    expect(fromBrowser.markdown.length).toBeGreaterThan(maxPageTextChars);
    expect(fromBrowser.markdown).toBe(fromSource.markdown);
    expect(fromBrowser.links).toEqual(fromSource.links);
    expect(fromBrowser.title).toBe(fromSource.title);
  });

  test("counts elements that hold little text", () => {
    const cells = Array.from({ length: 500 }, (_, index) => `<i>${index}</i>`).join("");
    const content = selectInPage(page(`<p>${cells}</p>`), { maxElements: 100 });

    expect(content?.cut).toBe(true);
    expect(content?.html).toContain("<i>90</i>");
    expect(content?.html).not.toContain("<i>110</i>");
  });

  test("leaves out what is inside the last element", () => {
    const content = selectInPage(page(`<div>${article(50)}</div>`), { maxElements: 2 });

    expect(content?.cut).toBe(true);
    expect(content?.html).toBe("<main><h1>The guide</h1><div></div></main>");
  });

  test("leaves out attributes that hold a file", () => {
    const picture = `data:image/png;base64,${"A".repeat(20_000)}`;
    const content = selectInPage(page(`${article(2)}<img alt="Chart" src="${picture}">`));

    expect(content?.html).toContain('<img alt="Chart">');
    expect(content?.html).toContain('href="/part/1"');
  });

  test("falls back to the body, and says when there is none to read", () => {
    const body = `<html><body><div>${article(2)}</div></body></html>`;
    expect(selectInPage(body)?.html).toStartWith("<body><div>");
    expect(selectInPage('<html><body style="display: none">Hidden</body></html>')).toBeNull();
  });
});
