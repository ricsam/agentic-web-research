import type { ContentMetrics } from "./markdown";

export type BrowserContent = {
  html: string;
  title: string;
  metrics: ContentMetrics;
  /** Only the start of the page's content is in `html`. */
  cut: boolean;
};

export type BrowserContentLimits = {
  maxTextChars: number;
  maxElements: number;
  maxAttributeChars: number;
};

/** Picks a page's main content, without navigation and the like, and no more
 * of it than the limits allow. It runs in the page itself, so it can use
 * nothing from outside this function. */
export function selectBrowserContent(limits: BrowserContentLimits): BrowserContent | null {
  const rootSelector = [
    "article",
    "main",
    '[role="main"]',
    "#main-content",
    "#content",
    ".main-content",
    ".article-content",
    ".docs-content",
    "[data-pagefind-body]"
  ].join(",");
  const noiseSelector = [
    "nav",
    "aside",
    "footer",
    "script",
    "style",
    "template",
    "noscript",
    "svg",
    "canvas",
    "form",
    "button",
    "dialog",
    '[role="navigation"]',
    '[role="banner"]',
    '[role="complementary"]',
    '[role="menu"]',
    '[role="menuitem"]',
    "[hidden]",
    '[aria-hidden="true"]',
    '[aria-label*="breadcrumb" i]',
    '[class*="sidebar" i]',
    '[id*="sidebar" i]',
    '[class*="breadcrumb" i]',
    '[id*="breadcrumb" i]',
    '[class*="table-of-contents" i]',
    '[id*="table-of-contents" i]',
    '[class*="dropdown" i]',
    '[class~="toc"]',
    "#toc"
  ].join(",");
  const normalize = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const metricsFor = (element: Element): ContentMetrics => {
    const textLength = normalize(element.textContent).length;
    const linkTextLength = Array.from(element.querySelectorAll("a"))
      .reduce((total, link) => total + normalize(link.textContent).length, 0);
    return {
      textLength,
      linkTextLength,
      paragraphCount: element.querySelectorAll("p").length,
      headingCount: element.querySelectorAll("h1, h2, h3, h4, h5, h6").length,
      preformattedCount: element.querySelectorAll("pre").length,
      tableCount: element.querySelectorAll("table").length,
      blockquoteCount: element.querySelectorAll("blockquote").length,
      listItemCount: element.querySelectorAll("li").length
    };
  };
  const scoreFor = (metrics: ContentMetrics) => {
    const nonLinkTextLength = Math.max(0, metrics.textLength - metrics.linkTextLength);
    return (
      nonLinkTextLength +
      metrics.paragraphCount * 120 +
      metrics.headingCount * 80 +
      metrics.preformattedCount * 160 +
      metrics.tableCount * 200 +
      metrics.blockquoteCount * 80 -
      metrics.linkTextLength * 0.75 -
      Math.max(0, metrics.listItemCount - 20) * 8
    );
  };
  const prepare = (element: Element) => {
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return null;
    const clone = element.cloneNode(true) as Element;
    clone.querySelectorAll(noiseSelector).forEach((node) => node.remove());
    const metrics = metricsFor(clone);
    return { clone, metrics, score: scoreFor(metrics) };
  };
  // The same as cutLongPage in markdown.ts.
  const cutLongPage = (root: Element) => {
    const nodes = document.createTreeWalker(root);
    let text = 0;
    let elements = 0;
    let cut = false;
    const remove = (node: Node | null) => {
      if (!node?.parentNode) return false;
      node.parentNode.removeChild(node);
      return (cut = true);
    };
    while (nodes.nextNode()) {
      let last: Node = nodes.currentNode;
      if (last.nodeType === 1) {
        elements += 1;
      } else if (last.nodeType === 3) {
        const characters = last as Text;
        const length = characters.data.replace(/\s+/g, " ").length;
        if (length > limits.maxTextChars) {
          characters.data = characters.data.slice(0, limits.maxTextChars);
          cut = true;
        }
        text += length;
      }
      if (text < limits.maxTextChars && elements < limits.maxElements) continue;

      while (remove(last.firstChild));
      for (; last !== root; last = last.parentNode!) while (remove(last.nextSibling));
      break;
    }
    return cut;
  };

  let best: ReturnType<typeof prepare> = null;
  for (const root of Array.from(document.querySelectorAll(rootSelector))) {
    const candidate = prepare(root);
    if (candidate?.metrics.textLength && (!best || candidate.score > best.score)) best = candidate;
  }
  if (!best && document.body) best = prepare(document.body);
  if (!best) return null;

  const title = normalize(best.clone.querySelector("h1")?.textContent) || document.title || location.href;
  const cut = cutLongPage(best.clone);
  // Such an attribute holds data, such as a picture, and nothing to read.
  for (const element of [best.clone, ...Array.from(best.clone.querySelectorAll("*"))]) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.value.length > limits.maxAttributeChars) element.removeAttributeNode(attribute);
    }
  }
  return { html: best.clone.outerHTML, title: title.slice(0, 1_000), metrics: best.metrics, cut };
}
