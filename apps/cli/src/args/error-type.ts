// Callable/constructable error types without a class declaration: the
// repository code standard forbids classes, while `instanceof Error` and
// `instanceof X` checks must keep working for callers and tests.

export interface ErrorType<Args extends readonly unknown[], E extends Error> {
  new (...args: Args): E;
  (...args: Args): E;
  readonly prototype: E;
}

export const defineErrorType = <Args extends readonly unknown[], E extends Error>(
  name: string,
  build: (args: Args, make: (message: string, options?: ErrorOptions) => E) => E,
  ...rest: [basePrototype?: object, constructorName?: string]
): ErrorType<Args, E> => {
  const basePrototype = rest[0] ?? Error.prototype;
  const constructorName = rest[1] ?? name;
  const prototype = Object.create(basePrototype) as E;
  const make = (message: string, options?: ErrorOptions): E =>
    Reflect.construct(
      Error,
      options === undefined ? [message] : [message, options],
      errorType,
    ) as E;
  const construct = (args: Args): E => Object.assign(build(args, make), { name });
  const errorType = function (...args: Args): E {
    return construct(args);
  };
  Reflect.defineProperty(errorType, "prototype", { value: prototype });
  Reflect.defineProperty(errorType, "name", { value: constructorName });
  Reflect.defineProperty(prototype, "constructor", {
    value: errorType,
    writable: true,
    configurable: true,
  });
  return errorType as unknown as ErrorType<Args, E>;
};
