// PROTOTYPE. Puts everything into one file that opens with a double click.
import { readFileSync as read, writeFileSync } from "node:fs";
import { rolldown } from "rolldown";

const text = (file) => read(new URL(file, import.meta.url), "utf8");
const styles = (style) =>
  Object.fromEntries(
    ["Door", "Button", "Camera", "Siren", "Guard"].map((n) => [n, text(`code/${style}/${n}.js`)]),
  );
const data = {
  api: text("api.guest.js"),
  reference: text("reference.txt"),
  code: { waiting: styles("waiting"), events: styles("events") },
  wasm: read(new URL("node_modules/quickjs-wasi/quickjs.wasm", import.meta.url)).toString("base64"),
};
const bundle = await rolldown({ input: new URL("page.js", import.meta.url).pathname });
const { output } = await bundle.generate({ format: "iife", minify: true });
const script = `window.PROTOTYPE=${JSON.stringify(data)};\n${output[0].code}`.replaceAll("</script", "<\\/script");
writeFileSync(
  new URL("object-code.html", import.meta.url),
  text("page.html").replace("/*SCRIPT*/", () => script),
);
