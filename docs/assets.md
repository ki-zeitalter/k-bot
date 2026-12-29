# Assets

Each asset has its own folder, `assets/<name>/`, with:

- **The prepared file** that the game loads. To replace an asset, keep the names of the folder and the file.
- **`reference.webp`**, the image it was generated from, if there is one.
- **`asset.json`**, which says where it came from and under which licence.

Put raw originals into `assets-raw/`. Git ignores that folder, and you can delete it after the merge. Never commit rejected attempts.

After adding, changing or removing an asset, run `npm run assets:credits`. It builds [CREDITS.md](../CREDITS.md) from all `asset.json` files.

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

**The angle** cannot be detected, so look at a picture of the model first. A model that faces +X needs `--turn=-90`, one that faces -X needs `--turn=90`, and one that faces -Z needs `--turn=180`.

**Clips** from several files are combined into one model. Their skeletons must be the same, so clips of another character are refused, even if its joints have the same names. All other clips are left out, and the command names them. This is how an android gets both of its clips:

```sh
npm run assets:prepare -- assets-raw/walking.glb assets/android/android.glb --walk=assets-raw/walking.glb --run=assets-raw/running.glb
```

**Before rigging**, a model must already face +Z, because the rigger expects it. This command turns the vertices themselves, but does not simplify, scale or compress anything. It does not take models that already have a skeleton or clips.

```sh
npm run assets:turn -- assets-raw/android.glb assets-raw/android-turned.glb --turn=-90
```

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
