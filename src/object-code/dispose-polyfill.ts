// Safari 27.2 lacks Symbol.dispose, which quickjs-wasi needs when code fails (ADR 0013).
// Import this module before importing quickjs-wasi.
export function ensureSymbolDispose(): void {
  for (const name of ["dispose", "asyncDispose"] as const) {
    if (typeof Reflect.get(Symbol, name) !== "symbol") {
      Object.defineProperty(Symbol, name, {
        value: Symbol.for(`Symbol.${name}`),
      });
    }
  }
}

ensureSymbolDispose();
