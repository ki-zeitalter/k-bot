# Asset platforms: coverage, cost, access and rights

Research for [#82](https://github.com/ki-zeitalter/k-bot/issues/82), done 2026-12-29. **All prices are as seen on that date**, in US dollars, before tax.

**How far to trust this.** The container's firewall blocks every vendor website, so no live pricing page, terms page or MCP server was opened. Two kinds of source were used:

- **[repo]**: read directly in the vendor's GitHub repo or npm package.
- Everything else: excerpts of the vendor's **own pages** returned by a web search limited to that vendor's domain. The links name the page to check; the wording, and whether a page is current, are not confirmed.

Nothing was signed up for, generated or tested. **Inference** marks conclusions the sources do not state.

## Comparison

|                                         | fal.ai                       | Scenario           | Meshy                     | Tripo                     | OpenArt                            | ElevenLabs (sound only)      |
| --------------------------------------- | ---------------------------- | ------------------ | ------------------------- | ------------------------- | ---------------------------------- | ---------------------------- |
| Images                                  | Yes                          | Yes                | Yes                       | Yes                       | Yes                                | Not checked                  |
| Tiling textures                         | Yes, with PBR maps           | Yes, with PBR maps | None found                | None found                | None found                         | No                           |
| Skyboxes                                | Yes                          | Yes                | None found                | None found                | None found                         | No                           |
| 3D models (GLB)                         | Yes                          | Yes                | Yes                       | Yes                       | **No**                             | No                           |
| Rigging, animation                      | Yes                          | Yes                | Yes                       | Yes                       | No                                 | No                           |
| Video                                   | Yes                          | Yes                | No                        | No                        | Yes                                | Not checked                  |
| Music, effects, voices                  | Yes                          | Yes                | No                        | No                        | Conflicting                        | Yes                          |
| Billing                                 | Prepaid, per use             | Subscription       | Subscription              | Prepaid, per use          | Subscription                       | Both                         |
| Sample, value used                      | **$3.62**                    | **about $6.97**    | $4.60, images and 3D only | $2.50, images and 3D only | about $3.50, images and video only | $0.10, effects only          |
| Sample, least payment                   | $10 top-up (older pages: $1) | $15 for a month    | $20 for a month           | $5 (top-ups from $1)      | $14, or $34 with commercial rights | Free tier, or $6 for a month |
| Works without a browser                 | Yes, API key                 | Yes, API key       | Yes, API key              | Yes, API key              | **No documented way**              | Yes, API key                 |
| Hard cap per key                        | Not confirmed for self-serve | Enterprise only    | **Yes, monthly**          | None found                | None found                         | **Yes**                      |
| Natural ceiling                         | Prepaid balance              | Monthly allowance  | Monthly allowance         | Prepaid balance           | Monthly allowance                  | Allowance                    |
| Publishable on the cheapest usable plan | Yes, but model licences vary | Yes, from Starter  | Yes, from Pro             | Probably                  | Unclear below Plus                 | Yes, from Starter            |

## Short answer

- **fal.ai is the only candidate that covers every type in the question and bills per use.** Scenario covers the same types by subscription.
- **OpenArt has no 3D output**, as far as its own material shows, and documents only a browser login. It does not fit as the main platform.
- **Tripo costs the same through fal as directly** for the model priced here, so a separate Tripo account saves nothing on 3D.
- **Sound does not need its own platform.** ElevenLabs effects cost the same per second through fal as directly.
- **The weak point of fal is spending control.** Meshy and ElevenLabs offer a hard cap per key. On fal, the prepaid balance is the only limit confirmed for a self-serve account.
- **Unattended use points to an API key**, not to an MCP login, on every platform.

## 1. Coverage

| Platform   | Reachable through MCP, API or CLI                                                                                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| fal.ai     | [MCP server for "video, images, audio and 3D" with 1,000+ models][fal-mcp] [repo]. PBR textures that tile: [PATINA][fal-patina]. Panoramas: [Iris360][fal-iris], 3200 × 1600. Rigging: [Hyper3D][fal-hyper3d], or Meshy with [rigging and animation options][fal-meshy75]. Sound: [ElevenLabs][fal-eleven] and others |
| Scenario   | [Images, video, 3D and audio across 500+ models][sc-skill] [repo], with skills for [textures][sc-textures], [skyboxes][sc-skyboxes], [rigging][sc-rigging] and [audio][sc-audio]                                                                                                                                      |
| Meshy      | [3D, retexturing, remeshing, rigging, animation, text to motion and images][meshy-mcp] [repo]. Downloads as GLB, FBX, OBJ and others. Its textures are applied to a mesh                                                                                                                                              |
| Tripo      | [Text, image and multi-view to 3D, texturing, rigging, retargeting and images][tripo-sdk] [repo]                                                                                                                                                                                                                      |
| OpenArt    | [Images and video][oa-cli] [repo]. Audio is disputed, see below                                                                                                                                                                                                                                                       |
| ElevenLabs | [Sound effects from 0.5 to 30 seconds, optionally looping][el-sfx], plus [music and speech][el-skills] [repo]                                                                                                                                                                                                         |

**OpenArt and 3D: the earlier claim holds, with one limit.** The CLI generates only [`image` and `video`][oa-cli], the official skills describe only [images and videos][oa-skills] [repo], and a search of OpenArt's site found no 3D product. The one hit was a [community workflow that calls Tripo with a separate key][oa-tripo]. This is absence of evidence: the live model list was not seen.

**OpenArt and audio: sources conflict.** Its skills say it makes sound ["only inside a generated video"][oa-exec] [repo, 2026-12-23]. A [page on its site][oa-higgs], about a week old, says Claude users get music and sound effects through MCP, but no voice-over.

**Panorama format.** The Iris360 excerpts describe equirectangular images. No HDR output was confirmed for any platform.

## 2. Price of the sample

20 concept images, 5 textured 3D models made from an image, 10 textures, 1 five-second video, 10 effects of five seconds each. No retries. The platforms run different models, so this compares cost, **not equal quality**.

### fal.ai: $3.62

| Item        | Unit price                                                    | Sum                    |
| ----------- | ------------------------------------------------------------- | ---------------------- |
| 20 images   | [Nano Banana 2.1 at 1K, about $0.040][fal-nb21]               | 20 × 0.040 = $0.80     |
| 5 models    | [Tripo H3.1, image to 3D, standard texture, $0.30][fal-tripo] | 5 × 0.30 = $1.50       |
| 10 textures | [PATINA, 1024², five maps, $0.08][fal-patina]                 | 10 × 0.08 = $0.80      |
| 1 video     | [Kling 3.0 Standard, no audio, $0.084 per second][fal-kling]  | 5 × 0.084 = $0.42      |
| 10 effects  | [ElevenLabs v3, $0.002 per second][fal-eleven]                | 10 × 5 × 0.002 = $0.10 |

A dearer mix comes to **$6.02**: [Nano Banana 2][fal-nb2] ($0.08 × 20 = 1.60), HD textures on the models (0.40 × 5 = 2.00), the same textures (0.80), [Seedance 2.0 at 720p][fal-seedance] ($1.52) and the same effects (0.10).

Extras: a panorama costs [$0.15][fal-iris]. Meshy rigging is listed at [$0.20][fal-pricing] and an animation at [$0.12][fal-meshy75].

### Scenario: about $6.97

Prices are in Creative Units (CU). Scenario says costs are not fixed and that a [dry run gives the exact price][sc-skill] [repo].

| Item        | Unit price                                                                      | Sum    |
| ----------- | ------------------------------------------------------------------------------- | ------ |
| 20 images   | [Nano Banana 3 at 1K, 8 CU][sc-gemini] [repo]                                   | 160 CU |
| 5 models    | [Tripo 3.1, image to 3D, 45 CU][sc-unreal], one worked example                  | 225 CU |
| 10 textures | [PATINA, 1024², five maps, 17 CU][sc-patina] [repo], quoted for retexturing     | 170 CU |
| 1 video     | [Gemini Omni, 8 s at 720p, 112 CU][sc-omni] [repo]; no 5 s price found          | 112 CU |
| 10 effects  | [Sonilo: 1 CU for 2 s, 8 CU for 20 s][sc-handbook]; 3 CU for 5 s is an estimate | 30 CU  |

Total 697 CU. [Starter is $15 for 1,500 CU][sc-plans], or $0.01 per CU, so **$6.97 of value and $15 paid**. The sample uses 46% of one month.

### Meshy: $4.60, partial

- 20 images with [Nano Banana 2.1 at 4 credits][meshy-pricing] = 80. 5 models with [Meshy 7.1 and a 2K/4K texture at 30 credits][meshy-mcp] [repo] = 150. Total 230 credits.
- [Pro is $20 a month for 1,000 credits][meshy-plans], so 230 × $0.02 = **$4.60 of value and $20 paid**.
- Tiling textures, video and effects are not covered. `meshy-6-lite` costs [15 credits textured][meshy-mcp] [repo], halving the cost of the models.

### Tripo: $2.50, partial

- 20 images at [$0.05][tripo-image] = $1.00. 5 models with [H3.1, image to 3D, standard texture at $0.30][tripo-h31] = $1.50.
- Tiling textures, video and effects are not covered.
- **Cost trap:** the CLI and MCP server [default to the P2 model][tripo-cli] [repo], at [$1.10 with standard texture][tripo-pricing]. Five models would then cost $5.50 instead of $1.50. The model must be named explicitly.

### OpenArt: about $3.50, partial

- 20 images with Nano Banana 2 at about 30 credits = 600. That figure is derived from a [comparison post][oa-pricing-guide], not a price list. One [Seedance 2.0 video, 5 s at 720p, at 400 credits][oa-alternatives]. Total 1,000 credits.
- [Starter is $14 for 4,000 credits][oa-plans]: 1,000 × $0.0035 = **$3.50 of value and $14 paid**. On Plus ($34 for 12,000), it is $2.83 of value and $34 paid.
- 3D is not covered. No credit price for effects was found.

### ElevenLabs, effects only: $0.10

[$0.12 per minute][el-api-pricing]: 10 × 5 s = 50 s, so 50 / 60 × 0.12 = $0.10. This equals fal's $0.002 per second.

### What a subscription would have to beat

Using fal's list prices, $15 buys about four such samples (15 / 3.62 = 4.1). Scenario Starter covers about two for $15 (1,500 / 697 = 2.2). **Inference:** for occasional use, pay per use is cheaper, and Scenario would have to win on its game-specific tools instead.

## 3. Billing, expiry and trials

| Platform   | Model                                                                                                    | Expiry                                                                                                            | Free start                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| fal.ai     | [Prepaid][fal-billing]. Minimum top-up conflicts: [$10 in the newest guide][fal-min10], $1 in older ones | [One year after purchase; not refundable][fal-terms]                                                              | [None on signup][fal-min10]                                                                                      |
| Scenario   | [Starter $15, Pro $45, Max $75 a month][sc-plans]; a third less when paid yearly                         | [Plan CU expire monthly][sc-faq]; top-ups last [12 months][sc-limits], though another page says 90 days to a year | [50 CU a day][sc-faq], after [a card is on file][sc-setup] [repo]. No API access                                 |
| Meshy      | [Pro $20, Premium $40, Ultra $100 a month][meshy-plans]. API keys [require Pro][meshy-mcp] [repo]        | [Plan credits do not roll over; bought packs do not expire][meshy-plans]. Pack prices not found                   | Free plan can connect to the [hosted MCP server by OAuth][meshy-mcp] [repo], but its models are not downloadable |
| Tripo      | [Prepaid, top-ups from $1][tripo-pricing]                                                                | [Bought API credits do not expire][tripo-faq]                                                                     | An old post promises free API credits; unconfirmed                                                               |
| OpenArt    | [$14, $34, $56 or $240 a month][oa-plans]                                                                | [Unused credits lapse monthly][oa-plans]                                                                          | [40 credits][oa-claude], no card                                                                                 |
| ElevenLabs | [Free, $6, $22, $99 a month][el-pricing], or [pay as you go][el-api-pricing]                             | Not found                                                                                                         | [10,000 credits a month][el-pricing], without commercial rights                                                  |

fal's optional monthly plans were left out: its pages disagree on tiers and on whether API calls are discounted. API use of fal does not need one.

## 4. Access from the container

| Platform   | Interactive                                                                                       | Unattended                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| fal.ai     | [`https://mcp.fal.ai/mcp-relay`, OAuth][fal-mcp] [repo]                                           | `FAL_KEY` with the [JavaScript client][fal-js] or the community [`genmedia` CLI][genmedia] [repo]       |
| Scenario   | [`https://mcp.scenario.com/mcp`, OAuth][sc-setup] [repo]                                          | Same URL with an [API key as HTTP header][sc-setup] [repo]; [from Starter][sc-api]                      |
| Meshy      | [`https://mcp.meshy.ai/mcp`, OAuth][meshy-mcp] [repo]                                             | Same URL with [`Authorization: Bearer`][meshy-mcp], or [`MESHY_API_KEY` with the CLI][meshy-cli] [repo] |
| Tripo      | [`tripo login`][tripo-cli], approved in any browser [repo]                                        | [`TRIPO_API_KEY`][tripo-cli] with the CLI or its local MCP server [repo]                                |
| OpenArt    | [`https://mcp.openart.ai/mcp`][oa-skills] or [`openart login`][oa-cli], both browser OAuth [repo] | Not documented. Its own instructions say to [skip API keys][oa-skills]                                  |
| ElevenLabs | [`https://api.elevenlabs.io/v1/mcp`, OAuth][el-mcp] [repo]                                        | API key with the REST API or [CLI][el-sfx] [repo]                                                       |

- **Meshy's local MCP package [stops working on 2027-03-15][meshy-mcp]** [repo]. Use the hosted server or the CLI.
- **fal's MCP server with a key is unsettled.** A [launch post][fal-mcp-post] shows a Bearer header on `mcp.fal.ai/mcp`; the newer [product page][fal-mcp-page] allows an `Authorization: Key` header and warns that the old setup fails with 401. The plain API avoids the question.
- **Tripo's separate [Studio MCP server][tripo-mcp]** uses OAuth and Studio credits, which [cannot pay for API calls][tripo-faq].
- The Tripo CLI [sends usage data by default][tripo-cli] [repo]; `TRIPO_ANALYTICS_ENABLED=0` turns it off.

### Hosts

Our firewall takes exact host names, so download hosts matter. **None of these lists was tested**, and only the vendor-documented or source-code hosts are shown. OAuth may need more.

| Platform   | Calls                                                                                                                                                                  | Downloads                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| fal.ai     | [`fal.run`, `queue.fal.run`][fal-js-hosts], [`rest.fal.ai`][fal-js-config] for uploads (**inference**), `mcp.fal.ai` for MCP, [`api.fal.ai`][fal-nb2-guide] for prices | [`v3.fal.media`][fal-queue] and [`v3b.fal.media`][fal-retention]; there may be others       |
| Scenario   | `mcp.scenario.com`, [`api.cloud.scenario.com`][sc-trouble]                                                                                                             | [`cdn.cloud.scenario.com`][sc-trouble]; uploads go to presigned URLs on an unconfirmed host |
| Meshy      | [`mcp.meshy.ai`, `api.meshy.ai`][meshy-mcp] [repo]                                                                                                                     | [`assets.meshy.ai`][meshy-retention]                                                        |
| Tripo      | [`openapi.tripo3d.ai`][tripo-sdk] [repo]                                                                                                                               | `cdn.tripo3d.ai` appears in [sample responses][tripo-task]; the real host is unconfirmed    |
| OpenArt    | `mcp.openart.ai`; the CLI's API host is not documented                                                                                                                 | [`cdn.openart.ai`][oa-cli] [repo]                                                           |
| ElevenLabs | `api.elevenlabs.io`                                                                                                                                                    | None: the API [returns the audio directly][el-sfx] [repo]                                   |

**Results must be saved at once.** Meshy deletes API files after [3 days][meshy-retention] on Pro. Tripo deletes them after [7 days][tripo-task]. fal's pages conflict, from [at least 7 days][fal-faq] to forever, and its links are [public to anyone who has them][fal-acl].

## 5. Spending caps

| Platform   | What exists                                                                                                                                                                                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| fal.ai     | [Budgets per key or account][fal-spending] by day, week or month. By default they only send email. Auto-lock is described as an [Enterprise opt-in][fal-faq], lags by about a minute and lets running jobs finish. For everyone: calls are [refused when the balance runs low][fal-faq]. Keys can be [limited to chosen models][fal-keys] |
| Scenario   | [Hard caps per member, project and key][sc-caps], but [restricted to Enterprise][sc-limits]. Otherwise API calls [fail once the CU are spent][sc-relax], unless Auto-Refill is on                                                                                                                                                         |
| Meshy      | [Optional monthly credit limit per key][meshy-auth]; beyond it, calls fail with [402][meshy-balance]. The CLI adds [`--max-credits`][meshy-cli] per run, checked against the estimate [repo]                                                                                                                                              |
| Tripo      | No cap per key found. The prepaid balance is the limit                                                                                                                                                                                                                                                                                    |
| OpenArt    | No cap found. The CLI has [`--dry-run` and a free price query][oa-cli] [repo]                                                                                                                                                                                                                                                             |
| ElevenLabs | [Optional credit limit per key][el-keys], plus endpoint scopes. Not documented for its OAuth MCP server                                                                                                                                                                                                                                   |

**Inference:** on a prepaid platform without automatic top-up, a small balance is a real hard limit for the whole account. It cannot separate factory runs from interactive sessions unless they use different accounts. Whether fal offers automatic top-up was not found.

## 6. Rights and publishing in a public repo

This is a reading of excerpts, not legal advice.

| Platform   | Output                                                                                                                                                                                 | Depends on the plan?                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| fal.ai     | The [terms][fal-terms] excerpts keep the customer's ownership of **inputs**; no clause on outputs was found. Commercial use follows [each model's licence][fal-faq], marked by a badge | No, on the **model**                                                                                                                            |
| Scenario   | [Assigned to the user, may be sold and sublicensed][sc-terms]                                                                                                                          | Yes. Free is ["personal and evaluation use only"][sc-pricing], not lifted by upgrading later                                                    |
| Meshy      | [Paid: the user owns it. Free: CC BY 4.0 with credit][meshy-rights]                                                                                                                    | Yes. Rights survive cancelling. Publishing in Meshy's own community makes a model CC0                                                           |
| Tripo      | [Paid: the user holds the rights the law gives][tripo-terms]                                                                                                                           | Yes. Pages disagree on free output: CC0, CC BY 4.0 or non-commercial. For API output, only a [blog post][tripo-rights] grants commercial rights |
| OpenArt    | [OpenArt claims no ownership][oa-terms]                                                                                                                                                | Yes. Commercial use needs [Plus or higher][oa-terms]; publishing from Starter is not addressed                                                  |
| ElevenLabs | [Paid: commercial use, no credit needed][el-publish]                                                                                                                                   | Yes. Free requires attribution and bars commercial use                                                                                          |

- **A non-commercial game is not enough.** Common open source licences let others use the files commercially. **Inference:** output limited to non-commercial use should not enter the repo under such a licence. That rules out the free plans of Scenario and ElevenLabs, and probably OpenArt Starter.
- **Nobody guarantees that output is protected or free of others' rights.** [fal][fal-terms], [Scenario][sc-terms] and [Tripo][tripo-terms] say so.
- **Fan work:** the user answers for infringement, and fal's [acceptable use policy][fal-aup] bans it for inputs and outputs. Paying for a plan does not license the books' names, covers or characters.
- **Inference:** record the platform, plan, model and date with each asset, since rights depend on them.

## Open unknowns

1. Every price and term above that is not marked [repo], against the live page. First: fal's price per model and minimum top-up.
2. Whether a self-serve fal account can use auto-lock, and whether automatic top-up exists.
3. Who owns fal output. Read the full terms, then the licence of each model we pick.
4. The actual hosts. One cheap generation per platform, with the firewall log open, would settle it.
5. Whether fal's MCP server accepts a key today.
6. Tripo's terms for API output, and any cap per key.
7. OpenArt's live model list, and whether its MCP server really makes sound.
8. Quality. Price says nothing about whether the results fit the game; that needs trial samples.

The suggested third-party OpenArt description at `artifacts.apis.io` was unreachable and is not used.

[fal-mcp]: https://github.com/fal-ai/fal-mcp/blob/f8355eb8ccabe1220f3e072862bf3183bfa98534/README.md
[fal-js]: https://github.com/fal-ai/fal-js/tree/b0f587d6efe5558ae15980d5ba1b8399f587502f/libs/client
[fal-js-hosts]: https://github.com/fal-ai/fal-js/blob/b0f587d6efe5558ae15980d5ba1b8399f587502f/libs/client/src/backup-domain.ts
[fal-js-config]: https://github.com/fal-ai/fal-js/blob/b0f587d6efe5558ae15980d5ba1b8399f587502f/libs/client/src/config.ts
[genmedia]: https://github.com/fal-ai-community/genmedia-cli/blob/66f7bf73b973038ecd2975a9fbefa1a3b1752dde/README.md
[fal-patina]: https://fal.ai/models/fal-ai/patina/material
[fal-iris]: https://fal.ai/models/speridlabs/iris360-dev
[fal-hyper3d]: https://fal.ai/models/hyper3d/rigging
[fal-meshy75]: https://fal.ai/models/meshy/v7.5/multi-image-to-3d/api
[fal-eleven]: https://fal.ai/explore/elevenlabs
[fal-nb21]: https://fal.ai/learn/devs/nano-banana-2-1-vs-nano-banana-2
[fal-nb2]: https://fal.ai/models/fal-ai/nano-banana-2
[fal-nb2-guide]: https://fal.ai/learn/tools/nano-banana-api
[fal-tripo]: https://fal.ai/models/tripo3d/h3.1/image-to-3d
[fal-kling]: https://fal.ai/models/fal-ai/kling-video/v3/standard/text-to-video
[fal-seedance]: https://fal.ai/learn/tools/seedance-2-0-vs-kling-3-0
[fal-pricing]: https://fal.ai/pricing
[fal-billing]: https://fal.ai/docs/documentation/model-apis/pricing
[fal-min10]: https://fal.ai/learn/tools/how-to-use-fal-in-gpt-6-3-astra
[fal-terms]: https://fal.ai/legal/terms-of-service
[fal-aup]: https://fal.ai/legal/acceptable-use-policy
[fal-faq]: https://fal.ai/docs/documentation/model-apis/faq
[fal-spending]: https://fal.ai/docs/documentation/organizations/spending-controls
[fal-keys]: https://fal.ai/docs/documentation/model-apis/authentication/key-based
[fal-mcp-post]: https://blog.fal.ai/connect-your-ai-to-1-000-models-with-the-fal-mcp-server/
[fal-mcp-page]: https://fal.ai/mcp
[fal-queue]: https://docs.fal.ai/model-apis/model-endpoints/queue
[fal-retention]: https://fal.ai/docs/documentation/model-apis/media-expiration
[fal-acl]: https://fal.ai/docs/documentation/model-apis/file-access-controls
[sc-skill]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario/SKILL.md
[sc-setup]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario/references/setup.md
[sc-textures]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-textures/SKILL.md
[sc-skyboxes]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-skyboxes/SKILL.md
[sc-rigging]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-rigging/SKILL.md
[sc-audio]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-audio/SKILL.md
[sc-gemini]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-gemini-image/SKILL.md
[sc-omni]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-gemini-omni/SKILL.md
[sc-patina]: https://github.com/scenario-labs/skills/blob/c9006719766142da89925fbad89a5b6dae03f1e2/skills/scenario-patina-retexture/SKILL.md
[sc-unreal]: https://unreal.scenario.com/
[sc-handbook]: https://unreal.scenario.com/handbook.html
[sc-plans]: https://help.scenario.com/articles/4276871610-pricing-plans
[sc-pricing]: https://www.scenario.com/pricing
[sc-faq]: https://help.scenario.com/articles/1129045411-frequently-asked-questions-faq
[sc-limits]: https://help.scenario.com/articles/7157036624-usage-limits-and-compute-units-cu
[sc-caps]: https://www.scenario.com/blog/ai-usage-limits-scenario
[sc-relax]: https://help.scenario.com/articles/2332232342-relax-mode-keep-generating-after-your-compute-units-run-out
[sc-api]: https://help.scenario.com/en/articles/api-usage-and-credits-creative-units
[sc-trouble]: https://mcp.scenario.com/docs/troubleshooting
[sc-terms]: https://www.scenario.com/terms-and-conditions
[meshy-mcp]: https://github.com/meshy-dev/meshy-mcp-server/blob/a442351bc3c895f1da8b6f4ecf68dcbfc978f0d5/README.md
[meshy-cli]: https://github.com/meshy-dev/meshy-cli/blob/2aa7c329b03805f54c37e6c2f93396efaf42ec72/README.md
[meshy-pricing]: https://docs.meshy.ai/en/api/pricing
[meshy-plans]: https://www.meshy.ai/pricing
[meshy-auth]: https://docs.meshy.ai/en/api/authentication
[meshy-balance]: https://docs.meshy.ai/en/api/v2/balance
[meshy-retention]: https://docs.meshy.ai/en/api/v2/asset-retention
[meshy-rights]: https://help.meshy.ai/en/articles/9992001-can-i-use-meshy-assets-commercially-license-copyright-explained
[tripo-sdk]: https://github.com/VAST-AI-Research/tripo-python-sdk/blob/7785426c7febb045afa84258be730d6d631f40cd/README.md
[tripo-cli]: https://www.npmjs.com/package/tripo-cli/v/0.11.6
[tripo-pricing]: https://developers.tripo3d.ai/en/pricing
[tripo-h31]: https://developers.tripo3d.ai/en/models/v3-1
[tripo-image]: https://developers.tripo3d.ai/en/docs/generation-text-to-image
[tripo-task]: https://developers.tripo3d.ai/en/docs/task-query
[tripo-faq]: https://docs.tripo3d.ai/other/support-faq.html
[tripo-mcp]: https://www.tripo3d.ai/help/mcp/getting-started-with-tripo-studio-mcp
[tripo-terms]: https://www.tripo3d.ai/terms
[tripo-rights]: https://www.tripo3d.ai/blog/commercial-use-ai-3d-models
[oa-cli]: https://github.com/OpenArt-AI/cli/blob/5af6389f439769253e4681565931f255e5ded720/README.md
[oa-skills]: https://github.com/OpenArt-AI/skills/blob/3cbe10f74702543ece2e472893254812cf066b9f/README.md
[oa-exec]: https://github.com/OpenArt-AI/skills/blob/3cbe10f74702543ece2e472893254812cf066b9f/skills/ad-variation/references/openart-execution.md
[oa-tripo]: https://openart.ai/workflows/seven947/easy-3d-model-with-tripo-api/yerY4knXZGsO47ieDsT1
[oa-higgs]: https://openart.ai/blog/higgsfield-mcp-alternatives/
[oa-pricing-guide]: https://openart.ai/blog/higgsfield-ai-pricing-guide/
[oa-alternatives]: https://openart.ai/blog/best-higgsfield-alternatives/
[oa-plans]: https://openart.ai/blog/what-is-openart/
[oa-claude]: https://openart.ai/mcp/claude-ai-image-generator/
[oa-terms]: https://openart.ai/suite/terms
[el-sfx]: https://github.com/elevenlabs/skills/blob/0b96c4747da23706eb3dcd1a305f3424417d3c10/sound-effects/SKILL.md
[el-skills]: https://github.com/elevenlabs/skills/tree/0b96c4747da23706eb3dcd1a305f3424417d3c10
[el-mcp]: https://github.com/elevenlabs/elevenlabs-mcp/blob/c6dc1688ead5e0e67cdcaa5e336bed647019340c/README.md
[el-api-pricing]: https://elevenlabs.io/pricing/api
[el-pricing]: https://elevenlabs.io/pricing
[el-keys]: https://elevenlabs.io/docs/overview/administration/workspaces/api-keys
[el-publish]: https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform
