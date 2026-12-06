// Type-level guard for the UI <-> server wire contract. The dashboard cannot
// import the server DTOs (browser bundle, Node-only history types), so the two
// declarations are tied together here: `pnpm typecheck` fails when a field is
// renamed, added or retyped on one side only. Server -> client for responses,
// client -> server for requests; exact key equality catches added fields.

import { describe, expectTypeOf, it } from "vitest";

import type * as Server from "../../../cli/src/ui/dto.js";
import type { CreateScanResult } from "./dashboard-api.js";
import type * as Client from "./types.js";

type ServerStreamOption = ReturnType<
  typeof Server.defaultStreamOptions
>[number];

type ServerQueued = Extract<Server.StartScanResult, { queued: true }>;

type Assignable<From, To> = [From] extends [To] ? true : false;

type DoneEvent = Extract<Server.UiProgressEvent, { type: "done" }>["data"];

describe("UI wire contract", () => {
  it("keeps server responses assignable to the dashboard types", () => {
    expectTypeOf<
      Assignable<Server.ApiScanSummary, Client.ApiScanSummary>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiFsListing, Client.FsListing>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiQueue, Client.QueueSnapshot>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiQueueTicket, Client.QueueTicket>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.StartScanResult, CreateScanResult>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiScanDetail, Client.ApiScanDetail>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiFileRow, Client.ApiFileRow>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiScanRun, Client.StreamRun>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiScanRequest, Client.ScanRequest>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.DriftInfo, Client.DriftInfo>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ProgressDto, Client.ProgressDto>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<ServerStreamOption, Client.StreamOption>
    >().toEqualTypeOf<true>();
    expectTypeOf<Assignable<DoneEvent, Client.DoneDto>>().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.ApiStreamCoverage, Client.StreamCoverage>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<Server.GateDto, Client.GateDto>
    >().toEqualTypeOf<true>();
  });

  // The form edits tool names as free strings; the server narrows `ossTools`
  // with isOssTool at runtime, so that one field is compared separately.
  it("keeps dashboard requests assignable to the server types", () => {
    expectTypeOf<
      Assignable<
        Omit<Client.CreateScanRequest, "ossTools">,
        Omit<Server.StartScanRequest, "ossTools">
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      Assignable<
        Omit<Client.AddStreamRequest, "ossTools">,
        Omit<Server.AddStreamRequest, "ossTools">
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<keyof Client.CreateScanRequest>().toEqualTypeOf<
      keyof Server.StartScanRequest
    >();
    expectTypeOf<keyof Client.AddStreamRequest>().toEqualTypeOf<
      keyof Server.AddStreamRequest
    >();
  });

  it("declares the same fields on both sides", () => {
    expectTypeOf<keyof Server.ApiScanSummary>().toEqualTypeOf<
      keyof Client.ApiScanSummary
    >();
    expectTypeOf<keyof Server.ApiFsListing>().toEqualTypeOf<
      keyof Client.FsListing
    >();
    expectTypeOf<keyof Server.ApiQueue>().toEqualTypeOf<
      keyof Client.QueueSnapshot
    >();
    expectTypeOf<
      Assignable<ServerQueued, Client.QueuedScan>
    >().toEqualTypeOf<true>();
    expectTypeOf<keyof ServerQueued>().toEqualTypeOf<keyof Client.QueuedScan>();
    expectTypeOf<keyof Server.ApiScanDetail>().toEqualTypeOf<
      keyof Client.ApiScanDetail
    >();
    expectTypeOf<keyof Server.ApiFileRow>().toEqualTypeOf<
      keyof Client.ApiFileRow
    >();
    expectTypeOf<keyof Server.ApiScanRun>().toEqualTypeOf<
      keyof Client.StreamRun
    >();
    expectTypeOf<keyof Server.ApiScanRequest>().toEqualTypeOf<
      keyof Client.ScanRequest
    >();
    expectTypeOf<keyof Server.DriftInfo>().toEqualTypeOf<
      keyof Client.DriftInfo
    >();
    expectTypeOf<keyof Server.ProgressDto>().toEqualTypeOf<
      keyof Client.ProgressDto
    >();
    expectTypeOf<keyof ServerStreamOption>().toEqualTypeOf<
      keyof Client.StreamOption
    >();
    expectTypeOf<keyof DoneEvent>().toEqualTypeOf<keyof Client.DoneDto>();
    expectTypeOf<keyof Server.GateDto>().toEqualTypeOf<keyof Client.GateDto>();
    expectTypeOf<
      Server.ApiScanSummary["status"]
    >().toEqualTypeOf<Client.ScanStatus>();
  });
});
