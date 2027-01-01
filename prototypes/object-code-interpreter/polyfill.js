// PROTOTYPE. Safari 27.2 has no Symbol.dispose, which quickjs-wasi needs when code fails. Import before the library.
if (!Symbol.dispose) Object.defineProperty(Symbol, "dispose", { value: Symbol("Symbol.dispose") });
