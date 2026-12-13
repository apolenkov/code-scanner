export const historyPath = { value: "" };

export const detectorBuilds = { count: 0 };

export const historyMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
) => {
  const actual = await importOriginal<typeof import("@codescan/history")>();
  return { ...actual, defaultHistoryPath: () => historyPath.value };
};

export const detectorsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
) => {
  const actual = await importOriginal<typeof import("@codescan/detectors")>();
  return {
    ...actual,
    createOssDetector: () => {
      detectorBuilds.count += 1;
      return {
        id: "oss",
        version: "oss@fixture",
        close: () => Promise.resolve(),
        scan: ({ item }: { readonly item: { readonly text: string } }) =>
          Promise.resolve({
            status: "ok" as const,
            findings: item.text.split("\n").flatMap((line, index) => {
              if (line === "stop-now") process.emit("SIGINT");
              const word = /^secret:(\w+)$/.exec(line)?.[1];
              return word === undefined
                ? []
                : [
                    {
                      kind: "credential-secret" as const,
                      excerpt: word,
                      span: { startLine: index + 1, endLine: index + 1 },
                      confidence: "high" as const,
                      detectorVersion: "oss@fixture",
                    },
                  ];
            }),
          }),
      };
    },
  };
};

export const preflightMock = () => ({
  runPreflight: () => Promise.resolve({ issues: [], notes: [], hints: [] }),
});

export const viewerTemplateMock = () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
});
