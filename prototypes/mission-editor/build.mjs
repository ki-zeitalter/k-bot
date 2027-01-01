// PROTOTYPE. Puts everything into one file that opens with a double click: node build.mjs
import { readFileSync as read, writeFileSync } from "node:fs";
import { rolldown } from "rolldown";

const at = (file) => new URL(file, import.meta.url);
const model = (name) => read(at(`../../assets/${name}/${name}.glb`)).toString("base64");
const sound = (name) => read(at(`../../assets/${name}/${name}.mp3`)).toString("base64");
const models = { android: model("android"), crate: model("supply-crate") };
const sounds = { "door-sound": sound("door-sound"), landing: sound("landing"), "station-hum": sound("station-hum") };
const bundle = await rolldown({ input: at("page.js").pathname });
const { output } = await bundle.generate({ format: "iife", minify: true });
const script = `window.MODELS=${JSON.stringify(models)};window.SOUNDS=${JSON.stringify(sounds)};\n${output[0].code}`.replaceAll("</script", "<\\/script");
writeFileSync(at("mission-editor.html"), read(at("page.html"), "utf8").replace("/*SCRIPT*/", () => script));
