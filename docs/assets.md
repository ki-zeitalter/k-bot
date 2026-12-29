# Assets

Each asset has its own folder, `assets/<name>/`, with:

- **The prepared file** that the game loads. To replace an asset, keep the names of the folder and the file.
- **`reference.webp`**, the image it was generated from, if there is one.
- **`asset.json`**, which says where it came from and under which licence.

Put raw originals into `assets-raw/`. Git ignores that folder, and you can delete it after the merge. Never commit rejected attempts.

After adding, changing or removing an asset, run `npm run assets:credits`. It builds [CREDITS.md](../CREDITS.md) from all `asset.json` files.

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

It warns when all assets together pass 200 MB.

## Exceptions

`assets/exceptions.json` lists the exceptions to the last two limits. The code owner decides on them; changes by the factory's agents to this list or to the check in `scripts/assets/` are [refused](software-factory.md#what-agents-may-not-change).

```json
[
  {
    "asset": "station-door",
    "limit": "file size",
    "reason": "Players stand right in front of it"
  }
]
```

`asset` is the name of the folder, and `limit` is `file size` or `licence`. All three fields are required.
