import { parseConfigFile } from "./config-file.adapter.js";

export const CONFIG_NAME = "code-scanner.config.json";

export const parseErrorOf = (json: string): unknown => {
  try {
    parseConfigFile(json, CONFIG_NAME);
    return undefined;
  } catch (error) {
    return error;
  }
};
