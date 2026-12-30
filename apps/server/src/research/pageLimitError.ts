/** The target page holds more than is read of one, or takes too long. Not a failure of the service. */
export class PageLimitError extends Error {
  readonly code = "PAGE_LIMIT_EXCEEDED";

  constructor(message = "Page is too large or takes too long to read.", options?: ErrorOptions) {
    super(message, options);
    this.name = "PageLimitError";
  }
}
