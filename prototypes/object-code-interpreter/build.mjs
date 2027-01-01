// PROTOTYPE. Puts everything into one file that opens with a double click.
import { readFileSync as read, writeFileSync } from "node:fs";
import { rolldown } from "rolldown";
const url = (f) => new URL(f, import.meta.url);
const data = {
  guest: read(url("guest.js"), "utf8"),
  wasm: read(url("node_modules/quickjs-wasi/quickjs.wasm")).toString("base64"),
};
const bundle = await rolldown({ input: url("page.js").pathname });
const { output } = await bundle.generate({ format: "es", minify: true });
const script = `window.PROTOTYPE=${JSON.stringify(data)};\n${output[0].code}`.replaceAll("</script", "<\\/script");
writeFileSync(
  url("interpreter-test.html"),
  read(url("page.html"), "utf8").replace("<script>/*SCRIPT*/", () => `<script type="module">${script}`),
);
