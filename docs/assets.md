# Assets

Each asset has its own folder, `assets/<name>/`, with:

- **The prepared file** that the game loads. To replace an asset, keep the names of the folder and the file. If a model gets new walk or run clips, adjust their speeds in `src/rendering/character-animation.ts`, too, or its feet slide.
- **`reference.webp`**, the image it was generated from, if there is one.
- **`asset.json`**, which says where it came from and under which licence.

Agents follow [their own instructions](../.agents/skills/make-asset/SKILL.md) from the prompt to the PR, with the style description and the rules for retries.

Put raw originals into `assets-raw/`. Git ignores that folder, and you can delete it after the merge. Never commit rejected attempts.

After adding, changing or removing an asset, run `npm run assets:credits`. It builds [CREDITS.md](../CREDITS.md) from all `asset.json` files.

## Generating

One command generates an image, model, texture or sound on [fal.ai](https://fal.ai), saves the result and records the step in `asset.json`. It needs a [key and a limit](agent-container.md#generating-assets-falai-key-and-limits):

```sh
npm run assets:generate -- supply-crate --model=fal-ai/nano-banana-2 --prompt="A supply crate …" --setting=aspect_ratio=1:1
npm run assets:generate -- supply-crate --model=meshy/t2.5/image-to-3d --file=image_url=assets-raw/supply-crate/1-nano-banana-2/images.0.png --setting=target_polycount=5000
```

The first argument is the name of the asset's folder. The page of a model on fal.ai lists its settings.

| Option                     | Meaning                                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `--model=<ID>`             | A model of the [model list](#the-model-list)                                                                            |
| `--prompt=<text>`          | For models that take one; for speech, the text to speak                                                                 |
| `--setting=<name>=<value>` | Any other setting, as often as needed. Numbers, `true`, `false` and lists are JSON. For a number as text, write `'"4"'` |
| `--file=<name>=<path>`     | A file for a setting such as `image_url`. It is sent inside the request; links are refused                              |
| `--again`                  | Sends and pays a request again that was cut off while it was sent, see below                                            |

**Results** are saved in `assets-raw/<asset>/<number>-<model>/`, a new folder for each attempt. `steps.json` in it says how they were made. When a later request uses a file from that folder, the command records those steps, too. So if you turn or edit a result, save it in the same folder.

**`asset.json`** always describes the newest result, with the credit line for Meshy models. Title, author and licence stay as you entered them. If you go back to an earlier attempt, copy its `steps.json` into `steps`.

**The price** is printed before the request is sent. It is fal.ai's estimate, or "at most" the maximum price of the model list if there is no estimate.

**The limit** counts per Git branch, so the command refuses to work on `main`. Each request is booked before it is sent. At the limit, the command shows what was spent; only the developer raises it, with `scripts/agent-container fal-limit`. Keep the amount of the limit out of the repository, issues and PRs; prices and costs may be named.

**Failed requests** are booked back if fal.ai does not bill them: errors of its own while generating, requests it did not accept, and all failures of Meshy T2.5. Others stay booked, because fal.ai may bill them.

**After an interruption**, run the same command again. It resumes the request without paying again. Do it soon, because fal.ai keeps results for an hour, large ones only for minutes. If the command was interrupted while sending, nobody can tell whether fal.ai has the request. It then stays booked, and only `--again` sends a new one.

**In a run of the software factory**, the agent uses the same command without a key. The variable `ASSET_RELAY_URL` names a relay (`scripts/factory/asset-relay/`) that has the factory's key and a limit for the run. It is there only if the ticket has [a line `Assets:`](software-factory.md#tickets-that-need-assets). What differs:

- The relay takes the model list from `main`, whatever the agent's copy says. It refuses addresses in settings and in the prompt, and embedded models that name other files.
- It reserves the maximum price of the list, not the estimate, and refuses all further requests once one would exceed the limit.
- Prices, totals and the limit are not shown.
- The command works on any branch.

### The model list

`scripts/assets/generators.json` holds the only models that can be used. Changes by the factory's agents are [refused](software-factory.md#what-agents-may-not-change).

| Field             | Content                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `name`            | The `generator` in `asset.json`                                                                      |
| `kind`            | The kind of asset it makes                                                                           |
| `maxPrice`        | The highest price of a request with the allowed settings, in US dollars. Dearer requests are refused |
| `promptField`     | The setting for the prompt, if it takes one                                                          |
| `maxPromptLength` | The longest prompt in characters, for models whose price depends on it                               |
| `files`           | Settings that take a file; those whose names end with `_urls` take several                           |
| `defaults`        | Settings to use unless others are chosen                                                             |
| `allowed`         | The only values allowed for a setting, above all for those that raise the price                      |
| `failuresAreFree` | `true` if the model's page says that failed requests are not billed                                  |

Nobody has read Tripo's terms yet. Do not publish a model made with it before that.

## Preparing a model

One command turns a raw model, whether generated, handmade or third-party, into the file for the game:

```sh
npm run assets:prepare -- assets-raw/crate.glb assets/supply-crate/supply-crate.glb --turn=-90 --height=1.2
```

It reads GLB and glTF files, but none with Draco compression or KTX2 textures. It never writes over a file that it reads. The result is one GLB file that stands on the origin, with meshopt compression and WebP textures of at most 1024 pixels.

| Option                      | Meaning                                                                                                      | Without it                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `--turn=<degrees>`          | Turns the model so that it faces +Z. Seen from above, positive angles turn counterclockwise                  | not turned                              |
| `--height=<metres>`         | Scales the model to this height. Generators often deliver a size of about 1, whatever the model shows        | keeps its size, read as metres          |
| `--triangles=<budget>`      | Simplifies the model to at most this many triangles                                                          | 15,000 with a skeleton, 5,000 without   |
| `--idle`, `--walk`, `--run` | The file with the clip of this name. If it has several clips, add the name of one: `--run=moves.glb#Running` | keeps a clip that already has this name |
| `--glow-…`                  | Which areas glow, see below                                                                                  | the defaults below                      |

**The angle** cannot be detected, so look at a picture of the model first. A model that faces +X needs `--turn=-90`, one that faces -X needs `--turn=90`, and one that faces -Z needs `--turn=180`.

**Clips** from several files are combined into one model. Their skeletons must be the same, so clips of another character are refused, even if its joints have the same names. All other clips are left out, and the command names them. This is how an android gets both of its clips:

```sh
npm run assets:prepare -- assets-raw/walking.glb assets/android/android.glb --walk=assets-raw/walking.glb --run=assets-raw/running.glb
```

**Lights glow** where the colour texture is bright cyan or amber, as on visors and windows. The command stores these areas in the GLB as a glow map, and the game needs nothing else. It reports how many pixels of each colour it found; single pixels do not count, and a model without any gets no glow map. A material that already glows stays as it is. That includes a model prepared before, so to try other thresholds, prepare the raw model again.

| Option                        | Meaning                                                                                                                                                                   | Default   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `--glow-cyan=<hue>-<hue>`     | The hues that count as cyan, in degrees from 0 to 360                                                                                                                     | `160-200` |
| `--glow-amber=<hue>-<hue>`    | The hues that count as amber. Rust-orange paint has hues of about 10 to 25                                                                                                | `25-65`   |
| `--glow-saturation=<percent>` | The lowest saturation of a light. Lower it if the pale middle of a light stays dark                                                                                       | `35`      |
| `--glow-brightness=<percent>` | The lowest brightness of a light. Lower it for dark lights, raise it if paint glows                                                                                       | `70`      |
| `--glow-map=<image>`          | A map painted by hand instead, for a model with one material: the lights in their colours on black, laid out like the colour texture. An all-black one turns the glow off | none      |

Hue, saturation and brightness are those of the HSV (or HSB) colour picker in image editors. Look at the result: a deep orange light has the same hue as rust-orange paint, so it needs a map painted by hand if `--glow-amber=20-65` makes paint glow, too.

**Broken tangents**, which riggers deliver now and then, would show as white flashes in the game. The command leaves out the tangents of such a mesh, and the game calculates its own.

**Before rigging**, a model must already face +Z, because the rigger expects it. This command turns the vertices themselves, but does not simplify, scale or compress anything. It does not take models that already have a skeleton or clips.

```sh
npm run assets:turn -- assets-raw/android.glb assets-raw/android-turned.glb --turn=-90
```

## Preparing an image

One command turns a raw image or texture into a WebP file, and also shrinks the reference image of a model:

```sh
npm run assets:prepare-image -- assets-raw/crate.png assets/supply-crate/reference.webp --size=768
```

The result is at most `--size` pixels wide and high, or 1024 without the option. The image keeps its shape, and a smaller one is not enlarged.

## Preparing a sound

One command turns a raw sound into an MP3 for the game and reports what can be measured about it, because an agent cannot hear:

```sh
npm run assets:prepare-sound -- assets-raw/hum.wav assets/station-hum/station-hum.mp3
```

It reads WAV files with one or two channels. Have the generator deliver WAV, too, even if it offers MP3: every sound then takes the same way and is compressed only once. Convert other formats to WAV first.

The MP3 has 128 kbit/s, or less if it would otherwise pass the limit of 1 MB. `--music` allows 2 MB, for assets of the kind `music`. A sound that is still too large at 64 kbit/s is refused.

The report describes the finished MP3, only the loop is judged in the raw sound:

| Line     | Meaning                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Length   | With silence                                                                                                                                                                                                                                                              |
| Loudness | How loud it seems to people, in LUFS (ITU-R BS.1770), and its highest peak. At a peak of about 0 dB, it may be distorted                                                                                                                                                  |
| Silence  | At the start and the end: everything below -60 dB                                                                                                                                                                                                                         |
| Fade-out | From where on the sound only gets quieter, if its end is at least 20 dB below its average level. A sound that dies away by itself counts, too                                                                                                                             |
| Loop     | Whether end and start fit together: no pause, no sudden change in level and no click where they meet, unless the rest of the sound has the same, as a rhythm does. More than 20 dB below the average level counts as a pause. Unimportant for a sound that is played once |

A loop that fits by these measures can still sound wrong, for example if its melody breaks off.

The MP3 has no gap of its own: MP3 adds silence at both ends, and the command writes into the file how much of it a player must cut off. A sound that fits as a loop is encoded as one, so that it still fits afterwards.

## Judging

One command starts the asset viewer, a page that shows the assets of the branch as the game does, with its own code for loading, lights and glow:

```sh
npm run assets:view
```

It prints its address. Started in the [Agent Dev Container](agent-container.md), the page opens in the host's browser, too; if you set `AGENT_DEV_PORT`, use that port there. Add `?asset=<name>` to open one asset at once. It uses the port of `npm run dev`; if that already runs in the same folder, open `/src/viewer/` there instead. The page is not part of the published game.

- **Models** are shown at game size, where an android is about 110 pixels tall as on a screen 1080 pixels high, or close up. Drag to turn a close-up, scroll to zoom. The guides show the direction +Z, the height and a grid of 1 m squares. Each clip has a button.
- **Sounds** have a play button, and can be looped to hear whether end and start fit together. They play at full volume; the game may play them more quietly.
- **Textures and images** are in the list, but not shown yet.

After preparing an asset again, reload the page.

An agent takes its pictures from the same page:

```sh
npm run assets:pictures -- android
```

This saves them in `screenshots/assets/<name>/`, replacing earlier ones: `game-size.png` without guides, `close-up-<side>.png` from four sides, and `clip-<name>-<1 to 4>.png` with four moments of each clip. The sides are those of a model that faces +Z, so `front` must show its front. The command fails if the model does not load.

## `asset.json`

```json
{
  "title": "Supply crate",
  "kind": "model",
  "origin": "generated",
  "author": "octocat",
  "licence": "CC BY-NC-SA 4.0",
  "creditLine": "Model created with Meshy – CC BY 4.0",
  "changes": "Repainted by hubot",
  "steps": [
    {
      "generator": "Meshy T2.5",
      "model": "<fal.ai model ID>",
      "date": "2026-12-29",
      "prompt": "A supply crate",
      "settings": {}
    }
  ]
}
```

| Field        | Content                                                                                          | Required                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `title`      | Name for readers of the credits                                                                  | always                                                                       |
| `kind`       | `model`, `texture`, `image`, `sound` or `music`                                                  | always                                                                       |
| `origin`     | `generated`, `handmade` or `third-party`                                                         | always                                                                       |
| `author`     | GitHub name of whoever made it or had it generated; for a third-party asset, of whoever added it | always                                                                       |
| `licence`    | Such as `CC BY-NC-SA 4.0`                                                                        | always                                                                       |
| `creditLine` | The credit that the generator or source asks for, naming who made a third-party asset            | for Meshy, and for third-party assets under CC BY or CC BY-NC-SA             |
| `source`     | Link to the original                                                                             | for third-party assets, and only there                                       |
| `changes`    | What was changed afterwards, and by whom                                                         | if changed; the check cannot notice that it is missing                       |
| `steps`      | Per request: `generator`, fal.ai `model` ID, `date`, `prompt`, `settings`                        | for generated assets, and only there; `prompt` is empty if a step takes none |

Models made with Meshy need the credit line of the example. Video is not supported yet.

Other fields and links to fal.ai are refused. Costs and request IDs do not belong in this public file either; the check does not find them inside `settings`.

A generated asset that somebody reworked still counts as generated, and `changes` names the person.

## What is checked

`npm run assets:check`, a part of `npm run check`, fails if:

- `asset.json`, a required field or the prepared file is missing
- the reference image is not WebP, or a file lies in `assets/` outside an asset's folder
- `CREDITS.md` is out of date
- a file is over 1 MB, or 2 MB for music (1 MB is 1024 × 1024 bytes)
- a third-party asset has a licence other than CC0, CC BY or CC BY-NC-SA
- a model has more than 15,000 triangles, or a texture over 1024 pixels
- a model is not a GLB file, does not load, needs other files, or has a damaged texture
- a model has clips other than `idle`, `walk` and `run`, or more than 4 joints per vertex
- a model does not stand on the origin, with the middle of its bottom at most 1 cm away

It warns when a model without a skeleton has more than 5,000 triangles, and when all assets together pass 200 MB.

## Exceptions

`assets/exceptions.json` lists the exceptions to the limits for file size, licences, triangles and texture size. The code owner decides on them; changes by the factory's agents to this list or to the check in `scripts/assets/` are [refused](software-factory.md#what-agents-may-not-change).

```json
[
  {
    "asset": "station-door",
    "limit": "file size",
    "reason": "Players stand right in front of it"
  }
]
```

`asset` is the name of the folder, and `limit` is `file size`, `licence`, `triangles` or `texture size`. All three fields are required.
