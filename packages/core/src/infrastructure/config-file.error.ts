// Shared config-file error type — split out so the top-level schema
// (config-file.adapter) and the customDetectors sub-schema
// (custom-specs) throw the same error without importing each other.

/** Config validation/IO error — `key` names the offending config key
 * (dot/index path, e.g. "concurrency.pi" or "customDetectors[0].id").
 * The CLI maps it to exit 2 with the message as-is. */
export class ConfigFileError extends Error {
  readonly key: string;

  constructor(key: string, detail: string, options?: ErrorOptions) {
    super(`config key "${key}": ${detail}`, options);
    this.name = "ConfigFileError";
    this.key = key;
  }
}

/** Throw a ConfigFileError — the `never` shorthand every validator uses. */
export const badConfig = (key: string, why: string): never => {
  throw new ConfigFileError(key, why);
};
