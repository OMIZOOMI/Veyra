type LocalRuntime = Readonly<{
  origin: string;
  targetUrl: string;
  reportDirectory: string;
}>;

const runtimeKey = Symbol.for("veyra.local.runtime");
const processState = globalThis as typeof globalThis & { [runtimeKey]?: LocalRuntime };

/** Only the dedicated loopback launcher calls this, before opening its listening socket. */
export function setLocalRuntime(runtime: LocalRuntime) {
  if (process.env.VEYRA_PUBLIC_ORIGIN !== undefined || processState[runtimeKey])
    throw new Error("Veyra Local requires a separate local process.");
  Object.defineProperty(processState, runtimeKey, { value: Object.freeze(runtime) });
}

export function localRuntime() {
  return process.env.VEYRA_PUBLIC_ORIGIN === undefined ? processState[runtimeKey] : undefined;
}
