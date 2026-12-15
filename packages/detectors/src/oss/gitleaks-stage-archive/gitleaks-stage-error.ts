// Class-free StageCollisionError factory with a stable constructor.name.

export interface StageCollisionError extends Error {
  readonly name: "StageCollisionError";
}

const stageCollisionErrorPrototype = Object.create(Error.prototype, {
  name: { value: "StageCollisionError" },
}) as StageCollisionError;

const stageCollisionErrorCtor = function (options: ErrorOptions): StageCollisionError {
  return Reflect.construct(
    Error,
    ["staging leaf already taken by a case/NFC twin", options],
    stageCollisionErrorCtor,
  ) as StageCollisionError;
};

Reflect.set(stageCollisionErrorCtor, "prototype", stageCollisionErrorPrototype);
Reflect.defineProperty(stageCollisionErrorCtor, "name", { value: "StageCollisionError" });
Reflect.defineProperty(stageCollisionErrorPrototype, "constructor", {
  value: stageCollisionErrorCtor,
  writable: true,
  configurable: true,
});

export const StageCollisionError = stageCollisionErrorCtor as unknown as {
  new (options: ErrorOptions): StageCollisionError;
  (options: ErrorOptions): StageCollisionError;
  readonly prototype: StageCollisionError;
};

export const stageCollisionError = (options: ErrorOptions): StageCollisionError =>
  new StageCollisionError(options);
