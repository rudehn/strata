import type { ContentfulStatusCode } from "hono/utils/http-status";

/** A refusal to be sent to the caller as it stands. */
export class HttpError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly index: number | undefined;

  constructor(status: ContentfulStatusCode, code: string, message: string, index?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.index = index;
  }
}
