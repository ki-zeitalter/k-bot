---
name: make-asset
description: "Make or replace an asset of the game (3D model, texture, image, sound, music, spoken line), from the prompt to the PR. Use when a task or ticket asks for an asset, or the code owner rejects one."
---

# Make an asset

A task here is a ticket or a developer's request in a session. Take each asset it asks for from the prompt to a PR. The code owner judges it there; merging means accepted.

`docs/assets.md` is the reference for every command, option and field used here. Read it before the first command.

## Ground rules

- **The task is the permission.** Work through to the PR without asking for approval on the way. In a session, show the developer the reference image or the result first if they ask to see it.
- **Make exactly the assets the task names.** No extras, no variants to choose from.
- **Our own world.** Names, quotes and designs from the Murderbot books or the TV series stay out of everything: assets, file names, spoken lines, reference images and prompts, even as "not like …". Describe what you want in your own words.
- **Generate only with `npm run assets:generate`.** It keeps the limit and records the steps.
- **Money stays private.** Prices, totals and limits appear in no commit, issue, PR or other file of the repo.
- **In a factory run**, the run's prompt decides how you commit, report and give up. It wins over this file.

## Steps

Work on a branch of its own: `assets:generate` refuses `main`, and the limit counts per branch. The examples make a supply crate; `<…>` is yours to fill in.

**Handmade and third-party files** skip steps 1 and 2. Write their `asset.json` yourself, then go on with step 3.

### 1. Reference image (models only)

Judging the design here is cheaper than in the model.

```sh
npm run assets:generate -- supply-crate --model=fal-ai/nano-banana-2 --setting=aspect_ratio=1:1 --prompt="<the object, its size and its parts>. <style description> <addition for 3D models>. Single object, entire object in frame, centered, plain light grey background, no ground shadow."
```

For a character, use `aspect_ratio=3:4` and ask for the full body from the front in a symmetrical A-pose, arms clearly away from the body, legs slightly apart, empty hands. The rigger needs clearly separate limbs.

Look at the image: it must show the whole object as the task describes it, in the style, evenly lit, without text or logos. Then store it, shrunk, beside the asset:

```sh
node -e 'require("sharp")(process.argv[1]).resize(768, 768, { fit: "inside" }).webp().toFile(process.argv[2])' assets-raw/supply-crate/<attempt>/images.0.png assets/supply-crate/reference.webp
```

Done when an image that passes is stored as `reference.webp`.

### 2. Generate

**Model:**

```sh
npm run assets:generate -- supply-crate --model=meshy/t2.5/image-to-3d --file=image_url=assets-raw/supply-crate/<attempt>/images.0.png --setting=target_polycount=5000
```

Use `target_polycount=15000` for a character, with `--setting=pose_mode=a-pose`.

**Rigging, for a character that moves.** The rigger expects a model that faces +Z and tears the legs of any other. So find the direction first: prepare the unrigged model as in step 3, take pictures as in step 4, and work out the angle. Then turn the raw model, saving it in the same folder so that its steps are recorded, and rig it. Rigging delivers a walk and a run clip as well.

```sh
npm run assets:turn -- assets-raw/<name>/<attempt>/model_glb.glb assets-raw/<name>/<attempt>/turned.glb --turn=<degrees>
npm run assets:generate -- <name> --model=meshy/rigging --file=model_url=assets-raw/<name>/<attempt>/turned.glb --setting=height_meters=<metres>
```

**Texture, sound, music, spoken line:**

```sh
npm run assets:generate -- <name> --model=fal-ai/patina/material --prompt="<surface> <style description> <addition for textures>"
npm run assets:generate -- <name> --model=fal-ai/stable-audio-3/small/sfx/text-to-audio --setting=duration=<seconds> --prompt="<source, material, room; for a loop: steady, constant, seamless loop>"
npm run assets:generate -- <name> --model=fal-ai/stable-audio-3/small/music/text-to-audio --setting=duration=<seconds> --prompt="<…>"
npm run assets:generate -- <name> --model=fal-ai/chatterbox/text-to-speech --prompt="<the words to speak>"
```

**Image that is shown as it is:** as in step 1, but with the addition for such images and without the last sentence of the prompt.

Done when the raw result is in `assets-raw/<name>/<attempt>/`.

### 3. Prepare

**Model**, with its real height in metres:

```sh
npm run assets:prepare -- assets-raw/supply-crate/<attempt>/model_glb.glb assets/supply-crate/supply-crate.glb --height=1.2
```

**Rigged model**, with both clips in one file:

```sh
npm run assets:prepare -- assets-raw/<name>/<attempt>/basic_animations.walking_glb.glb assets/<name>/<name>.glb --height=<metres> --walk=assets-raw/<name>/<attempt>/basic_animations.walking_glb.glb --run=assets-raw/<name>/<attempt>/basic_animations.running_glb.glb
```

**Sound**, from WAV; add `--music` for music:

```sh
npm run assets:prepare-sound -- assets-raw/<name>/<attempt>/audio.wav assets/<name>/<name>.mp3
```

**Texture or image**, as WebP, at most 1024 pixels wide and high unless the task needs a larger image:

```sh
node -e 'require("sharp")(process.argv[1]).resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).webp().toFile(process.argv[2])' assets-raw/<name>/<attempt>/images.0.png assets/<name>/<name>.webp
```

Patina delivers several images: first the plain picture of the surface, then its maps for colour, normals, roughness, metalness and height. The file names do not say which is which and the order can differ, so look at them. Keep only the maps the task needs: the colour map as `<name>.webp`, each other map as `<name>-<map>.webp`.

Done when the prepared file is in `assets/<name>/`, under its old name if it replaces an asset.

### 4. Check

Complete `asset.json` by the table of its fields in `docs/assets.md`. For a generated asset, `steps` must describe the attempt you kept. Then:

```sh
npm run assets:credits
npm run assets:check
npm run assets:pictures -- supply-crate   # models only
```

**Judge a model from its pictures.** Open every file in `screenshots/assets/<name>/`; a command that succeeds says nothing about the look.

| Look at                        | It passes if                                                              | Otherwise                                        |
| ------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------ |
| Direction, `close-up-front`    | it shows the front, so the model faces +Z                                 | `--turn`, before rigging if it is not rigged yet |
| Size, against the 1 m grid     | height, width and length are plausible for the real thing                 | `--height`                                       |
| Painted-in light, all sides    | the colours hold no shadows or highlights that stay when the side changes | a paid retry                                     |
| Glow                           | all lights glow, and nothing else, such as rust-orange paint              | `--glow-…`, or a map painted by hand             |
| `game-size`                    | you recognise the object at a glance                                      | a paid retry with a clearer silhouette           |
| Limbs, in all `clip-` pictures | arms and legs stay whole and attached, and feet move as in a real step    | check the direction before rigging, then a retry |

Look at a texture or image itself: the viewer does not show them yet.

**Measure a sound**, because you cannot hear it. The report of `assets:prepare-sound` has to fit the task:

- **Length**: as asked for, without the silence
- **Loudness**: the peak stays below 0 dB, and the loudness suits its purpose
- **Silence**: none at the start of a one-time sound, which would delay it
- **Fade-out**: none in a sound that is to loop
- **Loop**: `fits`, if it is to loop

How it sounds is for the code owner to say. Report what you measured and nothing about how it sounds.

If the task also puts the asset into the game, look at a picture from `npm run screenshot`, too.

Done when `npm run check` passes and every row or line above that applies does. In a session, commit the asset then.

### 5. PR

Commit `assets/<name>/` and `CREDITS.md`. Raw files and rejected attempts stay in `assets-raw/`, which Git ignores. Write the PR with `.agents/skills/pr/SKILL.md`. It also says:

- **How to judge**: `npm run assets:view` on this branch, and the names of the assets to judge
- **Sounds**, if there are any: "Nobody has listened to these sounds yet", with the measured values
- **Squash-merge**, if a file of an asset was replaced by another version within the PR: "Squash-merge this PR", so that the rejected file stays out of the history of `main`

Done when the PR is open and says all of this that applies.

## Retries

At most **three attempts per paid step** and asset. Reference image, model, rigging and each sound are steps of their own. Every request that is sent counts, except one that was only resumed after an interruption.

- **Before each retry, name the fault** you saw or measured, **and change something** that addresses it: the prompt, a setting, the seed or the reference image. Keep a list of attempts, faults and changes; you need it if the third one fails.
- **Pay only for what preparation cannot fix.** Direction, size, triangles, file size, glow and clip names are fixed in step 3, free of charge and as often as needed.
- **Retry a sound only for a fault you measured.**
- **A rejection by the code owner starts the count again.** Their reason is the fault to name.

**After the third failure**, a failed attempt is never committed as good enough:

1. Take the asset's folder back to how it is on `main`, or delete it if it is new, and run `npm run assets:credits`.
2. Finish the rest of the task without the asset. If it is new, leave out the code that imports it, too: a missing file fails the build. A replaced asset stays in use as it was.
3. In a session, open a **draft PR** with the attempts, the fault of each, and what to try next. The code owner decides how to go on.

**If the command refuses to send**, that is no attempt, and only the developer can help:

- **Limit reached**: stop generating, finish what needs no request, and tell the developer the command that the message names.
- **Key missing or expired**: ask the developer to run `scripts/agent-container fal-login` on their computer.

## Style description

Copy it word for word into the prompt of every reference image, texture and image, so that all assets look like one world. Your own words describe only the object.

> Realistic industrial science fiction, a remote corporate outpost. Functional, heavy-duty design with realistic proportions. Worn painted metal and dark steel, visible panel lines, slightly rounded edges, scratches and light dirt, no clean or glossy surfaces. Muted steel grey and charcoal with rust orange as the accent color. Small glowing details in cyan or amber. Clear silhouette that reads from a distance. No logos, no text.

For 3D models, including their reference images, and textures, add:

> PBR materials. Neutral, even lighting, with no shadows or highlights painted into the color texture.

For images that are shown as they are, add:

> Night, cold blue ambient light, pools of warm lamp light, light haze.

Sounds do not take it. Describe their source and surroundings in the same world: heavy, worn, industrial.
