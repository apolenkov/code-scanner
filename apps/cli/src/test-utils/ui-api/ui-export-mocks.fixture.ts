export const reportControl = { failAfterWrite: false };

export const reportMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof import("@codescan/report")>();
  return {
    ...actual,
    writeReport: async (...args: Parameters<typeof actual.writeReport>) => {
      const paths = await actual.writeReport(...args);
      if (reportControl.failAfterWrite) {
        throw new Error("forced report writer failure");
      }
      return paths;
    },
  };
};

export const viewerTemplateMock = (): Record<string, unknown> => ({
  loadHtmlTemplate: () => Promise.resolve("<script>__REPORT_JSON__</script>"),
});
