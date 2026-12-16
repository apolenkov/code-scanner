import type { IncomingMessage, ServerResponse } from "node:http";

import { UiApiError } from "../add-stream/api.js";
import type { UiRouteContext } from "../resume/routes.js";
import { sendUiJson } from "../scan-deps/security.js";

const HTTP_OK = 200;
const COLLECTION_SEGMENTS = 2;
const TICKET_SEGMENTS = 3;
const CANCEL_SEGMENTS = 4;

interface RouteShape {
  readonly collection: boolean;
  readonly ticket: boolean;
  readonly cancel: boolean;
}

const routeShape = (segments: readonly string[]): RouteShape => {
  const [, , , action] = segments;
  return {
    collection: segments.length === COLLECTION_SEGMENTS,
    ticket: segments.length === TICKET_SEGMENTS,
    cancel: segments.length === CANCEL_SEGMENTS && action === "cancel",
  };
};

type QueueAction = "snapshot" | "ticket" | "cancel";

const readAction = (shape: RouteShape): QueueAction | undefined => {
  if (shape.ticket) return "ticket";
  if (shape.collection) return "snapshot";
  return undefined;
};

const actionOf = (method: string | undefined, shape: RouteShape): QueueAction | undefined => {
  if (method === "GET" || method === "HEAD") return readAction(shape);
  if (method === "POST" && shape.cancel) return "cancel";
  return undefined;
};

export interface QueueRouteInput {
  readonly ctx: UiRouteContext;
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly segments: readonly string[];
}

const requireQueue = (
  ctx: UiRouteContext,
): NonNullable<NonNullable<UiRouteContext["runManager"]>["queue"]> => {
  const queue = ctx.runManager?.queue;
  if (queue === undefined) {
    throw new UiApiError("run-manager-unavailable", "the scan queue is unavailable");
  }
  return queue;
};

type QueueHandle = NonNullable<NonNullable<UiRouteContext["runManager"]>["queue"]>;

const dispatchAction = async (
  action: QueueAction,
  input: QueueRouteInput,
  queue: QueueHandle,
): Promise<void> => {
  const { ctx, req, res } = input;
  const ticketId = input.segments[2] ?? "";
  if (action === "snapshot") {
    sendUiJson(res, HTTP_OK, queue.snapshot());
    return;
  }
  if (action === "ticket") {
    sendUiJson(res, HTTP_OK, queue.ticket(ticketId));
    return;
  }
  await ctx.readJsonBody(req);
  queue.cancel(ticketId);
  sendUiJson(res, HTTP_OK, {});
};

export const dispatchQueueRoute = async (input: QueueRouteInput): Promise<void> => {
  const { ctx, res, segments } = input;
  const queue = requireQueue(ctx);
  res.setHeader("cache-control", "no-store");
  const shape = routeShape(segments);
  const action = actionOf(input.req.method, shape);
  if (action !== undefined) {
    await dispatchAction(action, input, queue);
    return;
  }
  if (shape.collection || shape.ticket || shape.cancel) {
    throw new UiApiError("method-not-allowed", "method not allowed");
  }
  throw new UiApiError("not-found", "not found");
};
