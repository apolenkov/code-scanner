import type { IncomingMessage, ServerResponse } from "node:http";

import { UiApiError } from "./ui-api.js";
import type { UiRouteContext } from "./ui-routes.js";
import { sendUiJson } from "./ui-security.js";

const HTTP_OK = 200;
const COLLECTION_SEGMENTS = 2;
const TICKET_SEGMENTS = 3;
const CANCEL_SEGMENTS = 4;

const routeShape = (segments: readonly string[]) => ({
  collection: segments.length === COLLECTION_SEGMENTS,
  ticket: segments.length === TICKET_SEGMENTS,
  cancel: segments.length === CANCEL_SEGMENTS && segments[3] === "cancel",
});

export const dispatchQueueRoute = async (
  ctx: UiRouteContext,
  req: IncomingMessage,
  res: ServerResponse,
  segments: readonly string[],
): Promise<void> => {
  const queue = ctx.runManager?.queue;
  if (queue === undefined)
    throw new UiApiError(
      "run-manager-unavailable",
      "the scan queue is unavailable",
    );
  const ticketId = segments[2] ?? "";
  const read = req.method === "GET" || req.method === "HEAD";
  const { collection, ticket, cancel } = routeShape(segments);
  res.setHeader("cache-control", "no-store");
  if (read && (collection || ticket)) {
    sendUiJson(
      res,
      HTTP_OK,
      ticket ? queue.ticket(ticketId) : queue.snapshot(),
    );
  } else if (req.method === "POST" && cancel) {
    await ctx.readJsonBody(req);
    queue.cancel(ticketId);
    sendUiJson(res, HTTP_OK, {});
  } else if (collection || ticket || cancel) {
    throw new UiApiError("method-not-allowed", "method not allowed");
  } else {
    throw new UiApiError("not-found", "not found");
  }
};
