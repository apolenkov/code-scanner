// Detector streams are peers: each is an adapter behind the Detector port and
// must not reach into a sibling's internals. Cross-stream imports are legal
// only through the sibling's index.ts barrel, so the boundary stays explicit
// the moment a new edge appears.
const detectorsDir = "packages/detectors/src";
export const detectorPackageZones = [
  {
    target: "packages/detectors",
    from: "packages",
    except: ["detectors", "core/src/index.ts"],
    message:
      "detectors consume core through its public index.ts port facade, never another package's internals (module-import-boundaries).",
  },
  {
    target: "packages/detectors",
    from: "apps",
    message:
      "detectors must not import composition-root or UI code from apps/ (module-import-boundaries).",
  },
];
const detectorStreams = ["agw", "pi", "oss", "custom"] as const;
// Non-stream helpers shared by all streams (e.g. shared/http-body.ts) —
// reachable from every stream, itself forbidden from stream internals.
const detectorsSharedDir = "shared";
export const detectorStreamZones = detectorStreams.map((stream) => ({
  target: `${detectorsDir}/${stream}`,
  from: detectorsDir,
  except: [
    stream,
    detectorsSharedDir,
    ...detectorStreams
      .filter((sibling) => sibling !== stream)
      .map((sibling) => `${sibling}/index.ts`),
  ],
  message: `detector stream boundary: '${stream}' may reach a sibling stream only through its index.ts barrel, never an internal path (module-import-boundaries).`,
}));
export const detectorSharedZones = [
  {
    target: `${detectorsDir}/${detectorsSharedDir}`,
    from: detectorsDir,
    except: [detectorsSharedDir],
    message:
      "shared/ helpers are stream-agnostic: they must not import a stream's internals — move stream-specific logic out of shared/ (module-import-boundaries).",
  },
];

/** Core layer folders: the single source for the layer paths used here and in boundaries.ts. */
export const coreDomainDir = "packages/core/src/domain";
export const coreApplicationDir = "packages/core/src/application";

// Onion boundary for packages/core: domain is innermost (no I/O, no node
// builtins, no other layers or packages), application orchestrates through
// ports (no fs/child_process/http — I/O lives in infrastructure/), and
// infrastructure is the only layer allowed to touch them. The `from:
// "packages"` zone shape also bans relative escapes into sibling packages
// (e.g. ../../report/src/...), which the specifier-level ban on @codescan/*
// cannot see.
export const domainZones = [
  {
    target: coreDomainDir,
    from: "packages",
    except: ["core/src/domain"],
    message:
      "domain/ is innermost: it may import only within domain/ — never application/, infrastructure/, or another package (module-import-boundaries).",
  },
  {
    target: coreDomainDir,
    from: "apps",
    message: "domain/ must not import application code from apps/ (module-import-boundaries).",
  },
];

// CLI layout: the dashboard server in apps/cli/src/ui sits on top of the scan
// and history code, so central/ and pi/ never reach back into it.
const cliUiZone = {
  target: ["apps/cli/src/central", "apps/cli/src/pi"],
  from: "apps/cli/src/ui",
  message:
    "central/ and pi/ must not import the dashboard server in ui/ (module-import-boundaries).",
};
export const cliZones = [cliUiZone];

// Integration contour: the named CLI tests drive dashboard-backed flows, so
// they may import ui/ — production files of central/ and pi/ still may not.
// `except` resolves against `from`, so "../ui" denotes the ui/ folder itself.
export const cliIntegrationZones = [{ ...cliUiZone, except: ["../ui"] }];

const applicationPackagesZone = {
  target: coreApplicationDir,
  from: "packages",
  except: ["core/src/domain", "core/src/application"],
  message:
    "application/ consumes domain/ and its own files only — infrastructure/ adapters and sibling packages depend on this layer, not vice versa (module-import-boundaries).",
};
const applicationAppsZone = {
  target: coreApplicationDir,
  from: "apps",
  message:
    "application/ must not import composition-root code from apps/ (module-import-boundaries).",
};
export const applicationZones = [applicationPackagesZone, applicationAppsZone];

// Integration contour: the named test/fixture files wire the layer to its
// real adapters and stay under the same onion — the only added allowance is
// the package facade src/index.ts. infrastructure/, sibling packages and
// apps/ remain forbidden for them.
export const applicationIntegrationZones = [
  {
    ...applicationPackagesZone,
    except: [...applicationPackagesZone.except, "core/src/index.ts"],
  },
  applicationAppsZone,
];
