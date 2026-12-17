export interface UiHttpClient {
  readonly authHeaders: {
    readonly "content-type": string;
    readonly "x-codescan-request": string;
    readonly "x-codescan-token": string;
  };
  readonly post: (
    ...[port, path, body, headers]: [
      port: number,
      path: string,
      body: unknown,
      headers?: Record<string, string>,
    ]
  ) => Promise<Response>;
  readonly get: (port: number, path: string) => Promise<Response>;
}

export const createUiHttpClient = (token: string): UiHttpClient => {
  const authHeaders = {
    "content-type": "application/json",
    "x-codescan-request": "1",
    "x-codescan-token": token,
  };
  return {
    authHeaders,
    post: (
      ...[port, path, body, headers = authHeaders]: [
        port: number,
        path: string,
        body: unknown,
        headers?: Record<string, string>,
      ]
    ) =>
      fetch(`http://127.0.0.1:${String(port)}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    get: (port, path) =>
      fetch(`http://127.0.0.1:${String(port)}${path}`, {
        headers: { "x-codescan-token": token },
      }),
  };
};
