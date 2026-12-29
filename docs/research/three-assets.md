# What three.js needs from generated assets

Research for [#84](https://github.com/ki-zeitalter/k-bot/issues/84), done 2026-12-29 against **three.js 0.188.0**, the version pinned in `package.json`.

Sources are the three.js source at [r188][three], the glTF 2.0 specification and Khronos guidelines, and the source repos of the glTF-Transform, meshoptimizer, MDN and GitHub docs, pinned to commits. The rendered documentation sites are not reachable from the Agent Dev Container. **Measured** marks a short test in that container, described in [section 7](#7-what-was-measured). **Inference** follows from the sources but is not stated there. **Rule of thumb** marks budgets that are starting points, not limits.

## Checklist for a generated asset

**3D model**

- [ ] One `.glb` file (glTF 2.0), with textures inside, that passes `gltf-transform validate` without errors.
- [ ] Metres, +Y up, front facing +Z, standing on the origin.
- [ ] Triangles (rule of thumb): prop up to 5,000, character up to 15,000, large set piece up to 30,000. Whole view under 150,000 triangles and a few hundred draw calls.
- [ ] One material if possible, two at most. Opaque or alpha-masked rather than blended.
- [ ] Metallic-roughness textures: base color, normal, and one packed occlusion/roughness/metalness map. 1024 px at most, 512 px for small props.
- [ ] File size (rule of thumb): under 500 KB for a prop, under 1 MB for a character.
- [ ] Meshopt geometry and WebP textures. No Draco, no KTX2 for now.
- [ ] If animated: one skeleton, at most 4 joint influences per vertex, clips with stable names (`idle`, `walk`), walk cycles in place.

**Other files**

- [ ] **Tiling texture**: square, power of two, 1024 px, seamless on all four edges, no baked light or shadow, WebP.
- [ ] **Sky or environment**: equirectangular 2:1. For lighting, real HDR data (`.hdr`, 1K is enough); a normal image serves only as a background.
- [ ] **Sound**: MP3 for effects, voices and music. Keep the lossless original outside the build.
- [ ] **Video**: MP4 with H.264, at most 720p, no audio track if it plays on a surface.
- [ ] No file over 1 MB in Git without a reason, never one over 50 MiB. Raw generator output stays out of Git.

## Short answer

- **Raw output is not usable as it is, but preparing it is easy.** A 200,000-triangle, 14.2 MB test model became 10,000 triangles and 188 KB within seconds, using npm packages only (measured).
- **Textures weigh more than triangles.** Three 2048 px maps take 67 MB of GPU memory however small the file is; at 1024 px they take 17 MB (measured).
- **An isometric camera changes little in the format.** It lets us use smaller models and textures, but three.js's distance-based level of detail stops being useful.
- **3D models fit better than sprites** for anything that moves or turns. Sprites suit effects, icons and flat decoration.
- **Plain Git is enough** if only prepared files are committed. Releases suit the originals; Git LFS has drawbacks here.

## 1. Models

### Format

- glTF is the format to ask for. [`GLTFLoader`][gltfloader] reads `.glb` and `.gltf`, with meshes, materials, skins, morph targets and animations.
- three.js also ships loaders for FBX, OBJ, USDZ and others ([list][loaders]). **Inference:** using them in the game means more loader code and less predictable materials. Convert to GLB during preparation instead.
- Loaders are not in the core. They are imported from `three/addons/...`, which is part of the installed package, so no new dependency is needed.
- **Vite:** `.glb`, `.hdr` and `.ktx2` are not in the built-in asset types of the installed Vite 8.4.6 (checked in its source); `.webp`, `.mp3`, `.mp4` and `.webm` are. Models need a `?url` import, an `assetsInclude` entry or the `public` folder (**inference**, not tried).

### Scale and orientation

- The specification fixes [+Y up, front facing +Z][spec-coords] and [metres][spec-units], right-handed. three.js uses the same axes and does not correct a wrong file.
- Khronos recommends a model that [sits on the origin at real-world size][3dc-geometry].
- **Inference:** generators do not know the real size of the thing, so each asset needs a stated target height and a normalizing step. Orientation needs a look at a rendered picture; no tool can tell which side is the front.

### Triangles, draw calls and file size

There is no limit in three.js. The best published numbers are from Khronos' 3D Commerce guidelines, written for shops and [expected to age][3dc-targets]:

| [Khronos target][3dc-targets]         | File | Triangles | Draw calls, target (max) | Textures |
| ------------------------------------- | ---- | --------- | ------------------------ | -------- |
| One of several items in a web planner | 1 MB | 40,000    | < 5 (50)                 | 1K       |
| Single item, mobile or web            | 3 MB | 150,000   | < 20 (500)               | 2K       |
| Single item, desktop web              | 3 MB | 250,000   | < 100 (800)              | 2K       |

The same page says to count [the whole application, not one asset][3dc-targets]. The planner row is closest to our game. The smaller numbers in the checklist are our own **rule of thumb**: they leave room for about ten to twenty models in view.

- Each mesh and material pair costs a draw call, and shadows draw casting objects again (**inference**). Many small parts are therefore worse than many triangles.
- For repeated props, three.js offers `InstancedMesh`, and the loader supports [`EXT_mesh_gpu_instancing`][gltfloader].
- Fine detail belongs in the [normal map, not the mesh][3dc-geometry].
- The CI and container browser renders without a GPU ([ADR 0001](../adr/0001-agent-dev-container.md)), so heavy scenes slow the tests first.

### Mesh compression

| Method                                         | In three.js r188                                                                      | Assessment                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Quantization (`KHR_mesh_quantization`)         | [Built in][gltfloader]                                                                | Always worth it; part of the meshopt step                                             |
| Meshopt (`EXT_` and `KHR_meshopt_compression`) | Needs [`setMeshoptDecoder`][gltfloader]; the decoder is one 29 KB file in the package | **Recommended.** Also [compresses animation][gt-cli]                                  |
| Draco                                          | Needs `DRACOLoader` and separately hosted decoder files (192 KB WASM plus wrapper)    | [Geometry only][gt-cli]. 166 KB against 188 KB in our test: not worth the extra parts |

Without the decoder, loading fails with `setMeshoptDecoder must be called before loading compressed files` (measured).

### Rigging and animation

- The specification gives [four joint influences per attribute set][spec-skin]. `GLTFLoader` maps only [`JOINTS_0` and `WEIGHTS_0`][gltfloader], so influences beyond four are ignored. Export with four.
- Clips arrive as `gltf.animations` and are played with [`AnimationMixer`][mixer], one per independently animated object. The clip name is the interface to our code, so it must be fixed in the request or during preparation.
- Several copies of a rigged character must be cloned with [`SkeletonUtils.clone`][skeletonutils], not `Object3D.clone`.
- `SkeletonUtils` can [retarget clips][skeletonutils] between skeletons. It needs matching or mapped bone names; quality with generated rigs is **unverified**.
- The [Simulation](../adr/0002-simulation-separate-from-rendering.md) moves objects. **Inference:** walk cycles must therefore stay in place, or the character moves twice.
- `gltf-transform optimize` [flattens the scene and joins named meshes by default][gt-cli]. For models whose parts our code moves by name, turn off `--flatten` and `--join`. gltfpack needs [`-kn`][gltfpack] for the same reason.

## 2. Textures and sky

### Material maps

| Map                                   | Content                                                              | Color space |
| ------------------------------------- | -------------------------------------------------------------------- | ----------- |
| Base color                            | Surface color, alpha for cut-outs                                    | sRGB        |
| Normal                                | [Tangent-space normals][spec-normal]                                 | Linear      |
| Occlusion, roughness, metalness (ORM) | [Red, green and blue channel][spec-orm]; one shared image is allowed | Linear      |
| Emissive                              | Glow, such as screens and lamps                                      | sRGB        |

- `GLTFLoader` [sets the color space itself][gltfloader]. A texture loaded alone with `TextureLoader` starts with [`NoColorSpace`][texture]: our code must set `SRGBColorSpace` for color maps, or they look washed out.
- Such a texture also starts with [clamped edges][texture]; tiling needs `RepeatWrapping`.
- An image from an image generator is only a base color. **Inference:** without normal and roughness maps it still works, with a fixed roughness value; that may suit a stylized look.
- Light and shadow painted into the base color clash with the game's own lights. Ask for flat, evenly lit textures.
- Transparent (`BLEND`) surfaces have [no solution that works in all cases][spec-alpha]; prefer `MASK`.

### Resolution and format

- Khronos advises [power-of-two sizes, usually no larger than 2048 px][ktx-artist], and allows ORM maps at [half the width and height][ktx-artist] of the base color.
- A texture's GPU memory depends on its pixels, not on its file size:

| Size    | PNG, JPEG, WebP or AVIF on the GPU | KTX2 (ETC1S) on the GPU |
| ------- | ---------------------------------- | ----------------------- |
| 2048 px | 22.4 MB                            | 2.8 MB (calculated)     |
| 1024 px | 5.6 MB                             | 0.7 MB                  |
| 512 px  | 1.4 MB (calculated)                | 0.17 MB (calculated)    |

| Format                 | For                                                                                         | Against                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| PNG, JPEG              | In the glTF core                                                                            | Largest files                                                                                 |
| **WebP**               | Small; [supported by all major browsers][mdn-images]; loader support [built in][gltfloader] | Uncompressed on the GPU                                                                       |
| AVIF                   | Slightly smaller                                                                            | [Newer browsers only][mdn-images]                                                             |
| KTX2 / Basis Universal | Stays compressed on the GPU                                                                 | Needs `KTX2Loader` and a hosted 527 KB transcoder; sides must be [multiples of 4][ktx-artist] |

**Recommendation:** WebP at 1024 px while there are few assets. KTX2 becomes worthwhile when GPU memory is the problem, for example with dozens of textured models or on phones. In our test the KTX2 file was larger (492 KB against 188 KB), and ETC1S left visible false highlights because it damaged the normal and ORM maps. Khronos likewise advises [UASTC for those maps and ETC1S for color][ktx-artist].

### Tiling

Seamlessness is a property of the image; no format provides it. **Inference:** a check can be automated by placing the image in a 2 by 2 grid for review. The ground is about as large as the view, so repetition will be visible from above.

### Sky and environment maps

- [`Scene.background`][scene] shows the sky; [`Scene.environment`][scene] lights all standard materials. They can be different files.
- Metal needs an environment map to look like metal, since it mostly shows reflections (**inference**). Robots make this matter for us.
- three.js loads [`.hdr`][hdr] and [Ultra HDR JPEG][ultrahdr], as equirectangular images. It prefilters them on load with a cube face of [a quarter of the image width, at least 256 px][pmrem]. **Inference:** a 1024 px wide map already reaches that minimum, so 1K is enough for lighting. A visible sky needs 2K to 4K.
- `RoomEnvironment`, in the package, gives neutral indoor lighting [with no file at all][roomenv]. It is a good start before generating anything.
- An ordinary generated image has no real brightness range. It works as a background but gives flat lighting.
- With an isometric camera looking down, the sky is usually not visible. Only its light remains.

## 3. Video and sound

### Video

| Choice                      | Support according to MDN                                                  |
| --------------------------- | ------------------------------------------------------------------------- |
| **MP4, H.264, AAC**         | [Every major browser][mdn-video]; H.264 carries patent licence conditions |
| WebM, AV1, Opus             | [Open and smaller; not on older Apple devices][mdn-video]                 |
| WebM, VP9 with transparency | [Safari does not support the transparency][mdn-video]                     |

- In a scene, a `<video>` element becomes a [`VideoTexture`][videotexture]. It has no mipmaps by default, so distant screens may flicker (**inference**). For full-screen clips, a plain `<video>` over the canvas is simpler.
- Browsers block autoplay with sound [until the user interacts][mdn-autoplay]. Muted video, or video without an audio track, is not blocked.
- **Inference:** a video running on its own clock makes screenshots differ from run to run. Tests should replace it with a still image.

### Sound

| Format      | Support according to MDN                                                   |
| ----------- | -------------------------------------------------------------------------- |
| **MP3**     | [All major browsers][mdn-audio]                                            |
| AAC in MP4  | [All major browsers][mdn-audio]; MDN's pick if only one format is possible |
| Opus in Ogg | Smaller at equal quality, but Safari only [since 18.4][mdn-containers]     |
| WAV         | Plays, but uncompressed; keep as source only                               |

- MP3 and AAC are equally safe. We suggest MP3 because it is the format generators commonly offer (**unverified** for the platforms on our map).
- three.js offers `AudioListener` (attached to the camera), [`Audio`][audio] for music and interface sounds, [`PositionalAudio`][positional] for sounds from a place, and `AudioLoader`. They wrap the Web Audio API and add no format support of their own.
- `AudioLoader` [decodes the whole file into memory][audioloader]: about 23 MB per minute of 48 kHz stereo (calculated). For long music use an `<audio>` element through [`setMediaElementSource`][audio].
- Audio also needs a [user action first][mdn-autoplay], so the game needs a start click or key press.
- MP3 encoders add short silence at the ends, which can be heard in loops. This is common knowledge we did not check against a source; Ogg or WAV avoids it for short loops.
- With an isometric camera, the listener sits far from the action, so distances to all sounds are similar. **Inference:** attach the listener to the player or the point the camera looks at.

## 4. Preparation tools

All of these ran in the Agent Dev Container (Linux, arm64) from npm alone, unless noted. A [factory run's](../adr/0003-factory-runs-in-three-stages.md) agent also reaches npm. Nothing was added to the project.

| Tool                                        | Does                                                                          | In the container                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [`@gltf-transform/cli`][gt-cli] 4.5.1 (MIT) | Inspect, validate, simplify, resize, WebP, meshopt, merge, resample animation | **Works.** First choice; also usable as a library                                                   |
| [`gltfpack`][gltfpack] 1.3 (MIT)            | Simplify and compress in one step                                             | Starts. The npm version has [no texture compression][gltfpack]                                      |
| `sharp` 0.35 (Apache-2.0)                   | Resize and convert images                                                     | Works; comes with glTF-Transform's CLI                                                              |
| `ktx2-encoder` 0.6 (MIT)                    | KTX2 textures in plain WebAssembly                                            | Works                                                                                               |
| Khronos [KTX-Software][ktx-software]        | Official `ktx` tool; glTF-Transform's own KTX2 commands [need it][gt-cli]     | **Not available.** Its download redirects to a host outside our allowlist                           |
| `@ffmpeg-installer/ffmpeg` (GPL-3.0 binary) | Convert audio and video                                                       | The arm64 binary works, with MP3, AAC, Opus, H.264 and VP9, but is from 2019 and has no AV1 encoder |
| `ffmpeg-static`                             | Same, newer                                                                   | Downloads its binary from GitHub releases during install, so expected to fail behind the firewall   |
| `fbx2gltf`                                  | FBX to glTF                                                                   | Linux binary is x86-64 only: no use in an arm64 container                                           |
| `obj2gltf`                                  | OBJ to glTF                                                                   | On npm; not run                                                                                     |
| Blender                                     | Rigging, retopology, baking                                                   | Not installed; would need a change to the image                                                     |

A preparation command that matches the checklist:

```sh
npx @gltf-transform/cli simplify raw.glb small.glb --ratio 0.05 --error 0.01
npx @gltf-transform/cli optimize small.glb asset.glb \
  --simplify false --compress meshopt --texture-compress webp --texture-size 1024
npx @gltf-transform/cli validate raw.glb
```

- `optimize` alone hardly reduces triangles: its default error limit is [0.0001][gt-cli]. The explicit `simplify` step is needed.
- Validate **before** compressing. The validator [cannot check meshopt data][gt-cli] (measured: `UNSUPPORTED_EXTENSION`).
- Simplification does not produce clean topology. It is fine for static props; for characters that bend at joints, ask the generator for a low-poly or retopologized model.
- What these tools cannot do: rig a character, fix bad UVs well, decide the front side, or separate parts that were generated as one mesh. The generator must deliver that.

## 5. Isometric view, and sprites as an alternative

### What an orthographic camera changes

- `OrthographicCamera` is in the three.js core and renders the same materials and models. Formats and preparation stay the same (measured).
- **Size on screen is constant**, set by the zoom. That gives a direct texture budget: a character 200 px tall on screen gains little from more than 512 px of texture (rule of thumb).
- **Level of detail by distance does not help.** three.js's [`LOD`][lod] uses distance divided by zoom, and under an orthographic camera distance does not change the size. One model per asset is enough.
- **Undersides and often the backs of buildings are never seen** if the camera angle is fixed. Tops and silhouettes matter most.
- `fitToWindow` in `src/rendering/index.ts` sets `camera.aspect`, which only a perspective camera has. An orthographic one needs its four edges updated instead.
- A perspective camera with a narrow field of view from far away looks nearly the same and keeps the choice open.

### Sprites compared with models

|                            | 3D models                           | Pre-made 2D sprites                                                                           |
| -------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------- |
| Turning                    | Any angle                           | One picture set per direction                                                                 |
| Animation                  | One rig, many clips                 | One picture per frame and direction                                                           |
| Consistency when generated | One object, always the same         | Every frame must match the others: hard for image generators (**unverified**, test in trials) |
| Light and shadow           | From the scene                      | Painted in; three.js sprites [cast no shadows][sprite]                                        |
| Camera change later        | Free                                | All pictures become useless                                                                   |
| GPU memory                 | About 17 MB with three 1024 px maps | About 126 MB for 8 directions, 5 clips, 12 frames at 256 px (calculated, uncompressed)        |
| Cost to generate           | One model, plus rig                 | Hundreds of consistent frames                                                                 |

**Assessment:** sprites are not a serious alternative for characters while the camera is undecided. They are a good choice for smoke, sparks, icons, decals and portraits. A middle way is to render sprites from a 3D model, but then the model is needed anyway. The package's `ImpostorAtlas` does this at run time, but is [experimental and needs `WebGPURenderer`][impostor], which we do not use.

## 6. Asset files in the repo

| Limit in plain Git on GitHub     | Value                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| Single file: recommended maximum | [1 MB][gh-limits]                                                                                   |
| Single file: warning             | [50 MiB][gh-large]                                                                                  |
| Single file: blocked             | [100 MiB][gh-large]                                                                                 |
| Upload through the browser       | [25 MiB][gh-large]                                                                                  |
| One push                         | [2 GB][gh-limits]                                                                                   |
| Whole repo                       | [Ideally under 1 GB, strongly recommended under 5 GB][gh-large]; [10 GB on disk][gh-limits] at most |

The practical problem starts earlier: Git keeps **every version** of a binary, and compressed files barely shrink further. Every clone, worktree setup and CI run pays for it. **Example:** 100 assets of 500 KB, each replaced four times, make 250 MB of history. Committing raw output at 15 MB each would make 7.5 GB.

| Alternative                        | For                                                                       | Against                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plain Git, prepared files only** | Nothing to set up; asset and code change in one PR; works in factory runs | History only grows                                                                                                                                                                                                                                                                                                                                                                             |
| [Git LFS][gh-lfs]                  | Small clones; files up to 2 GB on a free account                          | [10 GiB storage and 10 GiB download per month free][gh-lfs-billing]. Forks and Actions [count against the owner][gh-lfs-billing]; without a payment method, using up the download quota [disables LFS until next month][gh-lfs-billing]. [Does not work with GitHub Pages][gh-lfs]. `git lfs` is not installed in the container, and `actions/checkout` [skips LFS files by default][checkout] |
| [GitHub Releases][gh-releases]     | Under 2 GiB per file, no limit on total size or bandwidth                 | Not versioned with the code; needs a download step. The download host is outside our firewall allowlist                                                                                                                                                                                                                                                                                        |
| Separate asset repo                | Keeps this repo small                                                     | Two PRs per change; same limits                                                                                                                                                                                                                                                                                                                                                                |

**Recommendation:** commit prepared files to plain Git, with a CI check for single files over about 1 MB and a look at the total when it passes 200 MB (both rules of thumb). Put originals worth keeping in a release, or record prompt, model and seed instead. If the game is ever published on GitHub Pages, the site may be [at most 1 GB, with a soft limit of 100 GB traffic per month][gh-pages].

Moving to LFS later is possible, but removing old files from history means rewriting it.

## 7. What was measured

One synthetic model: a displaced sphere with three noisy 2048 px PNG maps, 200,000 triangles. It is not real generator output, and its regular shape compresses better than most models. Loaded with `GLTFLoader` 0.188.0 and an `OrthographicCamera` in the container's headless Chromium 161, without a GPU.

| File                              | Size    | Triangles | Texture memory | Load                                  |
| --------------------------------- | ------- | --------- | -------------- | ------------------------------------- |
| Raw                               | 14.2 MB | 200,000   | 67.1 MB        | 94 ms                                 |
| Simplified, meshopt, WebP 1024 px | 188 KB  | 9,999     | 16.8 MB        | 11 ms                                 |
| Same with Draco                   | 166 KB  | 9,999     | not measured   | not measured                          |
| Same with KTX2 (ETC1S) 1024 px    | 492 KB  | 9,999     | 2.1 MB         | 97 ms, including the transcoder start |

- Raw and WebP versions looked the same at 200 px on screen. The KTX2 version showed false highlights.
- Load times are single runs from localhost. They show the order of magnitude only.
- The same Chromium reports support for H.264, VP9, AV1, MP3, AAC, Opus and Vorbis, but not HEVC. Actual playback was not tested.

## Open unknowns

- **Real generator output**: triangle counts, UV quality, scale, orientation and rig quality differ by platform. The trials should run this checklist on real files.
- **Frame rate on real devices**: nothing was measured with a GPU or on a phone. The triangle and texture budgets are assumptions until then.
- **Target devices**: whether phones count is undecided. It is the main argument for KTX2.
- **Retargeting** shared animation clips onto generated skeletons.
- **Git LFS in the container and in factory runs**: which hosts it needs through the firewall was not tested.
- **AV1 and Opus on Apple devices**: taken from MDN, not tested.

[three]: https://github.com/mrdoob/three.js/tree/r188
[gltfloader]: https://github.com/mrdoob/three.js/blob/r188/examples/jsm/loaders/GLTFLoader.js
[loaders]: https://github.com/mrdoob/three.js/tree/r188/examples/jsm/loaders
[mixer]: https://github.com/mrdoob/three.js/blob/r188/src/animation/AnimationMixer.js
[skeletonutils]: https://github.com/mrdoob/three.js/blob/r188/examples/jsm/utils/SkeletonUtils.js
[texture]: https://github.com/mrdoob/three.js/blob/r188/src/textures/Texture.js
[scene]: https://github.com/mrdoob/three.js/blob/r188/src/scenes/Scene.js
[hdr]: https://github.com/mrdoob/three.js/blob/r188/examples/jsm/loaders/HDRLoader.js
[ultrahdr]: https://github.com/mrdoob/three.js/blob/r188/examples/jsm/loaders/UltraHDRLoader.js
[pmrem]: https://github.com/mrdoob/three.js/blob/r188/src/extras/PMREMGenerator.js
[roomenv]: https://github.com/mrdoob/three.js/blob/r188/examples/jsm/environments/RoomEnvironment.js
[videotexture]: https://github.com/mrdoob/three.js/blob/r188/src/textures/VideoTexture.js
[audio]: https://github.com/mrdoob/three.js/blob/r188/src/audio/Audio.js
[positional]: https://github.com/mrdoob/three.js/blob/r188/src/audio/PositionalAudio.js
[audioloader]: https://github.com/mrdoob/three.js/blob/r188/src/loaders/AudioLoader.js
[lod]: https://github.com/mrdoob/three.js/blob/r188/src/objects/LOD.js
[sprite]: https://github.com/mrdoob/three.js/blob/r188/src/objects/Sprite.js
[impostor]: https://github.com/mrdoob/three.js/blob/r188/examples/jsm/utils/ImpostorAtlas.js
[spec-coords]: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc?plain=1#L747-L749
[spec-units]: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc?plain=1#L754
[spec-skin]: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc?plain=1#L2024-L2031
[spec-normal]: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc?plain=1#L2858
[spec-orm]: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc?plain=1#L2885-L2890
[spec-alpha]: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc?plain=1#L2951
[3dc-geometry]: https://github.com/KhronosGroup/3DC-Asset-Creation/blob/3ba6cf7045f0b3bc7d845bc518ccdbd1356a3b93/asset-creation-guidelines-1.0/full-version/sec03_Geometry/Geometry.md
[3dc-targets]: https://github.com/KhronosGroup/3DC-Asset-Creation/blob/3ba6cf7045f0b3bc7d845bc518ccdbd1356a3b93/asset-creation-guidelines-1.0/full-version/sec99_PublishingTargets/PublishingTargets.md
[ktx-artist]: https://github.com/KhronosGroup/3D-Formats-Guidelines/blob/1a0a6b6aba238a79aca5885babdafe9b78a9c0c2/KTXArtistGuide.md
[ktx-software]: https://github.com/KhronosGroup/KTX-Software/tree/186a0b4a3a02f4c3606344f83c4e246033799a63
[gt-cli]: https://github.com/donmccurdy/glTF-Transform/tree/c5cfdeb0d57162b4d920104d2e8c203331f2810b/packages/cli
[gltfpack]: https://github.com/zeux/meshoptimizer/blob/67a14bf4845963b35b67f857234ab3baf62260d9/gltf/README.md
[mdn-images]: https://github.com/mdn/content/blob/b2fffe0449f6163d7fdb1d66e0169eab93b9c5f3/files/en-us/web/media/guides/formats/image_types/index.md
[mdn-video]: https://github.com/mdn/content/blob/b2fffe0449f6163d7fdb1d66e0169eab93b9c5f3/files/en-us/web/media/guides/formats/video_codecs/index.md
[mdn-audio]: https://github.com/mdn/content/blob/b2fffe0449f6163d7fdb1d66e0169eab93b9c5f3/files/en-us/web/media/guides/formats/audio_codecs/index.md
[mdn-containers]: https://github.com/mdn/content/blob/b2fffe0449f6163d7fdb1d66e0169eab93b9c5f3/files/en-us/web/media/guides/formats/containers/index.md
[mdn-autoplay]: https://github.com/mdn/content/blob/b2fffe0449f6163d7fdb1d66e0169eab93b9c5f3/files/en-us/web/media/guides/autoplay/index.md
[gh-large]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/working-with-files/managing-large-files/about-large-files-on-github.md
[gh-limits]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/creating-and-managing-repositories/repository-limits.md
[gh-lfs]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/working-with-files/managing-large-files/about-git-large-file-storage.md
[gh-lfs-billing]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/billing/concepts/product-billing/git-lfs.md
[gh-releases]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/releasing-projects-on-github/about-releases.md
[checkout]: https://github.com/actions/checkout/blob/main/action.yml
[gh-pages]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/pages/getting-started-with-github-pages/github-pages-limits.md
