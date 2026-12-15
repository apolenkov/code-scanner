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
  basePrototype: object = Error.prototype,
): ErrorType<Args, E> => {
  const prototype = Object.create(basePrototype) as E;
  const marker = function (): void {
    throw new Error(`use ${name} as a constructor or factory`);
  };
  const make = (message: string, options?: ErrorOptions): E =>
    Reflect.construct(Error, options === undefined ? [message] : [message, options], proxy) as E;
  const construct = (args: Args): E => Object.assign(build(args, make), { name });
  const proxy = new Proxy(marker, {
    get: (target, property): unknown =>
      property === "prototype"
        ? prototype
        : (target as unknown as Record<PropertyKey, unknown>)[property],
    apply: (_target, _thisArg, args): unknown => construct(args as unknown as Args),
    construct: (_target, args): object => construct(args as unknown as Args),
  });
  return proxy as unknown as ErrorType<Args, E>;
};
