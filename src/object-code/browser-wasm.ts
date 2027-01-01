import wasmUrl from "quickjs-wasi/quickjs.wasm?url";

let compiledModule: Promise<WebAssembly.Module> | undefined;

/** Fetches and compiles the QuickJS WASM module once for the browser page. */
export function loadBrowserQuickJsWasm(): Promise<WebAssembly.Module> {
  compiledModule ??= fetch(wasmUrl).then(async (response) => {
    if (!response.ok) {
      throw new Error(`Failed to load QuickJS WASM (${response.status})`);
    }
    return WebAssembly.compile(await response.arrayBuffer());
  });
  return compiledModule;
}
