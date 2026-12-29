# What a public Murderbot fan game may show

Research for [#83](https://github.com/ki-zeitalter/k-bot/issues/83), done 2026-12-29. Scope: a **public, non-commercial, open source fan game** based on Martha Wells' _The Murderbot Diaries_, with AI-generated assets. **This is not legal advice.** National copyright and trademark law was not researched.

**How far the evidence goes.** The research container could reach GitHub, but not the sites of the author, publisher, Apple or the asset platforms. Sources therefore come in two grades:

- **Read directly:** GitHub's policies and the fan-game repos, pinned to commits.
- **[S]:** seen only as search results (excerpts and summaries) of the linked page. Open the page before relying on it, above all for platform terms.

Statements marked **Inference** are our reading, not something a source says. "Not found" means the searches turned up nothing; it is neither permission nor prohibition.

## Short answer

- **No permission found, and no ban.** We found no fan-work policy from Wells, Tor/Macmillan or Apple, and no statement from any of them about fan _games_.
- **Wells is warm towards fan art and fan fiction in general.** That is goodwill, not a licence.
- **AI is the sensitive point.** We found no statement by Wells on AI fan art, but she is publicly critical of today's AI, and Tor withdrew a cover in November 2026 because it contained generative AI.
- **Every platform puts the infringement risk on us.** None of the terms seen has an exception for fan or non-commercial work.
- **GitHub acts on complaints.** For part of a repo it normally gives about one business day to fix the problem.
- **Safest course (inference):** original designs and text, a title without "Murderbot", a clear "unofficial" notice, and separate licences for code and assets that claim no rights in Wells' world.

## 1. The author

| Topic                  | What was found                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fan art                | In a [2020 podcast][sbtb] she describes looking at Murderbot fan art often and with pleasure. She is frustrated when fans treat her reblog as an official word on how Murderbot looks. [S]                                                             |
| Fan fiction            | In the same podcast: "I don't look at fanfiction", because the series is still running; finished series are an exception. In a [2017 OTW chat][otw] she calls stories and art based on her books a favourite experience. [S]                           |
| Fan games              | Not found                                                                                                                                                                                                                                              |
| Formal fan-work policy | Not found. The only FAQ seen linked on [her site][mw] is for beginning authors; that page was unreachable and is **unverified**                                                                                                                        |
| AI-generated fan art   | Not found                                                                                                                                                                                                                                              |
| AI in general          | [Scientific American, 2025][sciam]: "Murderbot is a machine intelligence, and ChatGPT is not." Her name is on the [Authors Guild open letter][ag] to AI company leaders, whose main demand is payment for authors whose work was used in training. [S] |

- A hostile [opinion piece from May 2026][fp] quotes sharper criticism of AI by Wells from an unnamed interview. The original was not found, so treat it as **unverified**. [S]
- **Rights are actively licensed.** Her [contact page][mw-contact] names her literary agent for film, translation and other subsidiary rights; games are not mentioned in the text seen. The agency announced an official [graphic novel][gn] in October 2026. Sellers describe Murderbot pins as [approved by Wells][pins] or [officially licensed][pins2]. [S]
- We found no official Murderbot game, and nothing on who holds game rights.

**Inference:** her remarks concern fan art and fiction. They do not extend to a game, to AI-generated work, or to reuse by others under an open source licence. The licensed products suggest that anything resembling merchandise is more sensitive than free fan work.

## 2. The publisher

- **Fan works:** no policy from Tor or Macmillan found.
- **Website material:** [Tor's terms][tor-terms] say "the creation of derivative works from" site material is "expressly prohibited". They also exclude AI training from permitted non-commercial use. These terms cover the website, and the copy seen may be old; they are not a fan-work policy. [S]
- **Quotes and images:** Macmillan sends requests to reuse text or images to a [permissions form][mac-contact]. [S]
- **AI art:** Tor withdrew the cover of an Ilona Andrews novel in November 2026 after finding generative AI in it, and reportedly pointed to existing bans in its policy and artist contracts ([Publishers Weekly][pw], [Book Notification][bn]). Tor's own post was not seen. The rule concerns Tor's covers, not fan works. [S]
- **Book copyright pages:** whether the Murderbot books carry an AI-training notice is **unverified**.

## 3. The TV series

- **Fan works:** no Apple policy on Murderbot fan works found.
- **Website content:** [Apple's website terms][apple-site] say "no part of the Site and no Content may be copied" except as the terms allow. [S]
- **Press images:** the [Apple TV+ press terms][apple-press] allow news, editorial and promotional use, by registered outlets, within a time window around a title's debut. Reposting beyond that needs written consent. They may predate the current press site. [S]
- **Several rights holders:** Apple credits [Paramount Television Studios][apple-news] with the production and Wells' books as the [source][apple-show]. [S]

**Inference:** a game asset is not a press use, so stills, key art, logos and trailer footage are out, both in the repo and as reference images for a generator. The show's armour, helmet, sets and ships are a separate layer of design with their own owners. The actors' faces and voices raise personality rights on top. Goodwill from Wells would cover none of this.

## 4. GitHub

Read directly, at commit `4810584`.

- We are [responsible for having the right to post content][gh-tos] we did not create. Publishing also lets other users view and fork it.
- Content that [infringes any proprietary right][gh-aup], including copyright, trademark and right of publicity, is not allowed. No fan-work exception is stated.
- **Copyright complaints** follow the [DMCA process][gh-dmca]. If the notice targets part of a repo, we get about one business day to change it. If it targets the whole repo, GitHub disables it at once. We can send a counter notice; the owner must then go to court to keep the content down.
- Notices are [published][gh-dmca]. Forks are not disabled automatically, so material may live on in forks.
- Repeated infringement can [end the account][gh-dmca].
- **Trademark complaints** turn on [misleading or confusing others][gh-tm] about affiliation. Confusion without intent gets a chance to be cleared up.
- GitHub's [synthetic media policy][gh-ai] targets abuse, extremist and non-consensual intimate content. It does not restrict AI-made game assets.
- A code search of GitHub's [published notices][dmca-repo] found none mentioning "murderbot" or "martha wells". Macmillan does use the process: a [March 2026 notice][dmca-mac] concerns one of its non-fiction books.

## 5. Asset platforms

All rows are [S]. Plans and terms change, so check the live page when choosing.

| Platform       | Work based on others' rights                                                                                               | Who owns the output                       | Free plan                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
| [OpenArt][oa]  | Infringing content prohibited; we warrant our uploads; risk in outputs is ours, even after its "IP Safety Check"           | OpenArt claims no ownership               | Non-commercial use only                                                 |
| [Scenario][sc] | Infringing uploads, training and generation prohibited; [training images need rights][sc-faq]                              | Assigned to us, subject to the terms      | [No commercial use, even after upgrading][sc-price]                     |
| [fal.ai][fal]  | [Prohibited for inputs and outputs][fal-aup]; no promise that outputs are non-infringing                                   | No clear assignment seen (**unverified**) | Not checked                                                             |
| [Meshy][me]    | Infringement prohibited; the [use policy][me-aup] (older copy) names prompts and reference images aimed at protected works | Ours on paid plans                        | Meshy owns it and licenses it to us under CC BY 4.0; credit required    |
| [Tripo][tr]    | We warrant that inputs and outputs do not infringe                                                                         | Not Tripo's, per current terms            | [CC0 per its Legal Center][tr-legal]; other Tripo pages contradict this |

- **No exception found.** No platform's text mentions fan art or exempts non-commercial use. The excerpts are partial.
- **Filters:** Scenario says some models [block named characters and brands][sc-filter], whether or not the user holds a licence. We found nothing on "Murderbot" specifically.
- **Ownership is only between us and the platform (inference).** Neither a paid plan nor a CC0 or CC BY label clears rights held by Wells, Apple or anyone else.
- **Licence fit (inference):** output limited to non-commercial use cannot be placed under a licence that allows commercial use, such as MIT, CC BY or CC0. This matters for OpenArt and Scenario free plans.

## 6. How comparable fan games do it

We found no finished open source Murderbot game. Of the GitHub search results, [one][mb-game] holds only a README, licence and `.gitignore`, and names no source. Another project, a [Claude Code output style][mb-style], credits Wells and leaves quoted text outside its MIT licence.

These games adapt other people's works. They were read directly and chosen for relevance, not as a representative sample:

| Project                                     | Source credit                                                                                     | Code                    | Assets                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------- |
| [OpenZ][openz] (1996 game _Z_)              | "not affiliated with or endorsed by"; names and characters belong to their owners; all assets new | GPL-3.0                 | [CC BY-NC-SA 4.0][openz-assets], granting no rights to _Z_                            |
| [Tom Sawyer][tom] (1980 anime)              | Unofficial, non-commercial; no anime images in the repo; invites rights holders to open an issue  | MIT                     | [CC BY-NC-SA 4.0][tom-assets], excluding the anime's designs. Lists the AI tools used |
| [Majo no Tabitabi][majo] (novels and anime) | Unofficial, non-profit; title, characters and setting belong to their owners                      | MIT, original code only | Per item, in [credits][majo-credits] and a manifest                                   |
| [Fantasy Crescendo][fc] (Touhou)            | Calls itself a derivative and points to the creator's fan-work rules                              | GPL-2.0 or later        | Per item; ask the creator                                                             |
| [Project 86][p86] (_86: Eighty Six_)        | Calls itself a community fan game; no ownership notice in its README                              | GPL-3.0                 | No separate licence in its README                                                     |

The common pattern is an unofficial notice, original assets, and a code licence kept apart from assets. **None of this proves the games are lawful or tolerated.** Touhou differs from our case because its creator publishes fan-work rules.

## 7. Practical list

This section is our reading of the facts above, sorted by relative risk.

### Avoid

- "Murderbot" or "The Murderbot Diaries" as the game's title, logo, domain or package name, or any wording that suggests an official product.
- Passages from the books, including famous lines, in dialogue, UI, trailers or prompts stored in the repo.
- Book covers, graphic novel art, Apple stills, logos, music, audio or footage, even as placeholders.
- Designs recognisable from the TV series, and the likeness or voice of its actors or the audiobook narrators.
- Fan art by others without the artist's permission.
- Any of the above as **reference image, training data or prompt**. That includes prompts naming the show, an actor, a cover artist or "in the style of" one.
- Donations, ads, sales or merchandise.
- One open source licence over everything, as if it covered Wells' characters and world.

### Uncertain: decide deliberately

- **Murderbot itself and other named characters, places and companies.** Using them is the heart of fan work, and also where the claim of a derivative work is strongest. New characters in a similar setting are safer.
- **Coined terms** such as SecUnit. Own terms are safer.
- **Retelling a book's plot.** A new story is safer.
- **AI-generated assets.** Even if allowed, they may meet disapproval from the author's community. Being open about them is the honest course.
- **The repo description,** which currently places the game in the "murder bot universe". Fine as a description, but better joined by an "unofficial" notice.

### Low risk

- General ideas and genre elements: a security android with its own will, corporate space, survey missions, drones, hacking, a dry narrator, if expressed in our own way.
- Original designs, names, text, music and sound.
- A neutral title such as the current `k-bot`, with the source named only in a factual credit.
- Prompts that describe our own design in plain words.
- A written record per asset: tool, plan, date, prompt, inputs and resulting licence.

### Suggested notice

> k-bot is an unofficial, non-commercial fan project inspired by _The Murderbot Diaries_ by Martha Wells. It is not affiliated with or endorsed by Martha Wells, her publishers, Apple or the producers of the TV series. All rights in the original works belong to their respective owners. The licences in this repository cover only our own code and assets. Some assets were made with AI tools; see the asset credits. Rights holders with concerns: please open an issue.

A notice reduces confusion. It does not replace permission.

### Licensing our own work

The repo has no licence file yet, so by default others get only GitHub's view-and-fork rights. **Suggestion:** an open source licence such as MIT for code, and a separate asset licence such as CC BY-NC-SA 4.0 with per-item exceptions. A non-commercial asset licence fits the project, but does not meet the usual definition of open source.

## Open unknowns

1. Whether Wells has said anything about fan games, or about AI images of her characters, on her blog, Tumblr or Bluesky. Those sites were unreachable.
2. What the FAQ on her site contains.
3. Who holds the game rights.
4. Whether "Murderbot" is a registered trademark. The search found no record, but no trademark register was queried.
5. The full current terms of all five platforms, especially ownership at fal.ai and the free plan at Tripo.
6. How the law that applies to the project treats fan works. This needs a lawyer if it matters.

Only the rights holders can settle whether the project is welcome. Her agent is the published contact for subsidiary rights. Nobody was contacted for this research.

[sbtb]: https://smartbitchestrashybooks.com/podcast/426-all-about-murderbot-with-martha-wells/
[otw]: https://www.transformativeworks.org/transcript-for-otw-10th-anniversary-chat-with-seanan-mcguire-martha-wells/
[mw]: https://www.marthawells.com/
[mw-contact]: https://www.marthawells.com/contact.htm
[sciam]: https://www.scientificamerican.com/article/were-light-years-away-from-true-artificial-intelligence-says-murderbot/
[ag]: https://authorsguild.org/app/uploads/2024/09/Authors-Guild-Open-Letter-to-Generative-AI-Leaders.pdf
[fp]: https://www.fandompulse.com/p/martha-wells-goes-to-war-against
[gn]: https://maassagency.com/deal-martha-wells-8/
[pins]: https://worldbuildersmarket.com/products/murderbot-pin-art-quote-plan
[pins2]: https://www.etsy.com/uk/listing/1427524423/murderbot-officially-licensed-pin
[tor-terms]: https://torpublishinggroup.com/terms-of-use/
[mac-contact]: https://us.macmillan.com/contact/
[pw]: https://www.publishersweekly.com/pw/by-topic/industry-news/publisher-news/article/101841-tor-pulls-ilona-andrews-cover-over-generative-ai-use.html
[bn]: https://www.booknotification.com/news/tor-withdraws-ilona-andrews-this-crown-will-not-rule-me-cover-after-confirming-ai-use/
[apple-site]: https://www.apple.com/legal/internet-services/terms/site.html
[apple-press]: https://www.apple.com/legal/apple-tv-plus-press/terms.html
[apple-news]: https://www.apple.com/tv-pr/news/2025/07/apples-acclaimed-sci-fi-series-murderbot-lands-season-two-renewal/
[apple-show]: https://www.apple.com/tv-pr/originals/murderbot/
[gh-tos]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/site-policy/github-terms/github-terms-of-service.md#d-user-generated-content
[gh-aup]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/site-policy/acceptable-use-policies/github-acceptable-use-policies.md
[gh-dmca]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/site-policy/content-removal-policies/dmca-takedown-policy.md
[gh-tm]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/site-policy/content-removal-policies/github-trademark-policy.md
[gh-ai]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/site-policy/acceptable-use-policies/github-synthetic-media-and-ai-tools.md
[dmca-repo]: https://github.com/github/dmca
[dmca-mac]: https://github.com/github/dmca/blob/1ac45355b1e3c2dbd3b4896784e80ffabb4f8a7d/2026/03/2026-03-18-macmillan.md
[oa]: https://openart.ai/suite/terms
[sc]: https://www.scenario.com/terms-and-conditions
[sc-faq]: https://help.scenario.com/articles/1129045411-frequently-asked-questions-faq
[sc-price]: https://help.scenario.com/articles/4276871610-pricing-plans
[sc-filter]: https://help.scenario.com/articles/8779329416-content-policy-copyright-what-each-model-allows
[fal]: https://fal.ai/legal/terms-of-service
[fal-aup]: https://fal.ai/legal/acceptable-use-policy
[me]: https://www.meshy.ai/terms-of-use
[me-aup]: https://www.meshy.ai/acceptable-use-policy
[tr]: https://www.tripo3d.ai/terms
[tr-legal]: https://studio.tripo3d.ai/sitehost-legal/legal-center/
[mb-game]: https://github.com/JeffreySmith/murderbot-game/tree/96f79b7c6e2efa18397b955e93f9029e7265e95f
[mb-style]: https://github.com/stepnovmi/murderbot/tree/5e98de52da18fadcb963f5c85d32f7249546345a
[openz]: https://github.com/playopenz/OpenZ/tree/2d28f3bc9d69c2218da1978704f230302e33ac08
[openz-assets]: https://github.com/playopenz/OpenZ/blob/2d28f3bc9d69c2218da1978704f230302e33ac08/docs/LICENSE-ASSETS.md
[tom]: https://github.com/simo718/tom-sawyer-game/tree/cdf205b42b8b058ae3f5631985bdba26b4597ed7
[tom-assets]: https://github.com/simo718/tom-sawyer-game/blob/cdf205b42b8b058ae3f5631985bdba26b4597ed7/LICENSE-ASSETS.md
[majo]: https://github.com/shoal-rat/majo-no-tabitabi/blob/c275f2f3b96debfedc9614dc51925763d822b736/README.en.md
[majo-credits]: https://github.com/shoal-rat/majo-no-tabitabi/blob/c275f2f3b96debfedc9614dc51925763d822b736/CREDITS.md
[fc]: https://github.com/HouraiTeahouse/FantasyCrescendo/tree/5f9802e2e30ca57fcacbfa89501cacc4d6263200
[p86]: https://github.com/Taliayaya/Project-86/tree/90e07c122547c57522214c054c1b6dadae3be817
