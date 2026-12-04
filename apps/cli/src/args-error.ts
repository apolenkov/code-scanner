/** Usage/flag error — message names the offending flag; main() maps it to
 * usage on stderr and exit 2. Its own module so the flag parser, the gate
 * rules and the arg contract can share it without an import cycle. */
export class ArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArgsError";
  }
}
