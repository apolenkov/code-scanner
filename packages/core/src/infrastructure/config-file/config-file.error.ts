// Shared config-file error type — split out so the top-level schema
// (config-file.adapter) and the customDetectors sub-schema
// (custom-specs) throw the same error without importing each other.

/** Config validation/IO error — `key` names the offending config key
 * (dot/index path, e.g. "concurrency.pi" or "customDetectors[0].id").
 * The CLI maps it to exit 2 with the message as-is. */
export interface ConfigFileError extends Error {
  readonly name: "ConfigFileError";
  readonly key: string;
}

const configFileErrorMarker = function (): void {
  throw new Error("use configFileError()");
};
const configFileErrorType: typeof configFileErrorMarker = new Proxy(configFileErrorMarker, {
  get: (target, property): unknown => {
    if (property === "prototype") return configFileErrorPrototype;
    if (property === "name") return "ConfigFileError";
    return (target as unknown as Record<PropertyKey, unknown>)[property];
  },
});
const configFileErrorPrototype = Object.create(Error.prototype, {
  constructor: {
    value: configFileErrorType,
    writable: true,
    enumerable: false,
    configurable: true,
  },
}) as ConfigFileError;

export const ConfigFileError = configFileErrorType;

/** Create a ConfigFileError naming the offending config key. */
export const configFileError = (
  key: string,
  detail: string,
  options?: ErrorOptions,
): ConfigFileError =>
  Object.assign(
    Reflect.construct(
      Error,
      [`config key "${key}": ${detail}`, options],
      configFileErrorType,
    ) as ConfigFileError,
    { name: "ConfigFileError" as const, key },
  );

/** Throw a ConfigFileError — the `never` shorthand every validator uses. */
export const badConfig = (key: string, why: string): never => {
  throw configFileError(key, why);
};
