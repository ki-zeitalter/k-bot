# How other engines and editors connect objects, events and code

Research for [#152](https://github.com/ki-zeitalter/k-bot/issues/152), as of 2026-12-31. It collects facts and patterns that fit. The decisions belong to [#156](https://github.com/ki-zeitalter/k-bot/issues/156) (objects) and [#157](https://github.com/ki-zeitalter/k-bot/issues/157) (events).

**How far to trust a claim.** Links without a mark are docs, source code or issues that I read. **[E]** means I saw only a search excerpt, because the site is not reachable from the dev container. "Inference" is my own conclusion.

## In short

1. An object is almost always a thin container with a list of parts. Code is one of those parts, not the object itself.
2. A copy stores only its differences from its template. A changed value stays; everything else follows the template.
3. Events find receivers in three ways: a link set in the editor, a shared name or tag, or a subscription in code. Most systems offer more than one.
4. The most widespread complaint is the same everywhere: links and settings stored by **name** break on a rename, often silently.
5. Editors for non-programmers give conditions a place of their own. Engines for programmers leave them to code.
6. Source, the engine behind Half-Life 2 and Portal, is the closest match for "button opens door, camera raises alarm". Arma 3's Eden Editor is the closest match for code typed into a mission editor.

## Comparison

| | Object | Template and copy | Event reaches receiver by | Condition | Settings shown in the editor |
|---|---|---|---|---|---|
| **Godot** | Tree of nodes, saved as a scene | Instance of a scene; overrides kept per property | Editor link (node and method), code, or group name | Code | `@export` on a script variable |
| **Unity** | GameObject with components [E] | Prefab, nested prefab, variant [E] | Editor link (object, method, fixed argument) or code | Code | Public or `[SerializeField]` fields [E] |
| **PlayCanvas** | Entity with components, one of them for scripts | Template; overrides per field | Code only: on one object, or app-wide by name | Code | `@attribute` comment on a class member |
| **Roblox** | Tree of instances, scripts among them | Package; versions with per-copy attributes | Code only: event object, or tag to find objects | Code | Attributes on the object |
| **Source / Hammer** | Entity with key-values, inputs and outputs | Instance of a map file [E] | Editor link: output → target **name** → input | Separate logic entities | Key-values declared by the entity class |
| **Arma 3 Eden** | Unit, object, trigger or module with attributes | Not researched | Trigger that checks a condition, or code | Code field on the trigger [E] | Attributes, including an Init code field [E] |
| **Fortnite Creative** | Ready-made device with options [E] | Not researched | Editor link: event → device → function [E] | Mostly dedicated devices [E] | Device options [E] |
| **GDevelop** | Object with behaviours and variables | Custom object with variants | No sender: rules are checked every frame | First-class: condition list beside action list | Behaviour properties |

## Findings per tool

### Godot

- A scene is a tree of nodes and [serves as both prefab and level][gd-key]. Instances [follow changes to the source scene, except for properties overridden on the instance][gd-inst]; a revert button marks each override.
- A shared resource, such as a physics material, [must be made unique before one instance can change it][gd-inst].
- Signals are [linked in the editor or in code][gd-sig]. The editor generates a receiver method and shows an icon beside it, so the link is visible from the code.
- Groups work like tags. The docs' own example is close to our game: when an enemy spots the player, [`call_group("guards", "enter_alert_mode")`][gd-groups] alerts all guards.
- The docs separate two directions: signals are for [responding to behaviour, not starting it, and are named in the past tense; calling a method starts behaviour][gd-org].
- `@export` supports [ranges, enums, groups and typed references to other nodes][gd-exp].
- **Complaints**: reusing a branch as its own scene means [node paths miss their targets and signal links made in the editor break][gd-org]. Renaming an exported variable [loses the values set in the editor][gd-10644] (open proposal).

### Unity

- A UnityEvent link stores [target object, type name, method **name**, argument and an on/off state][un-event].
- If the method no longer exists, the runtime lookup [returns null without a message][un-event]. The Inspector does [show `<Missing …>`][un-drawer], but only to someone who looks there.
- Prefabs can be nested, and a variant is a prefab based on another. Unity recommends variants over many overrides on single instances. [E: [overrides][un-over], [variants][un-var]]
- Saved values are keyed by field name; `[FormerlySerializedAs]` carries them over a rename. [E: [API][un-former]]
- **Complaints**: renamed methods break links without a console warning, and methods that look unused turn out to be called from a scene. [E: [2020][un-c1], [2018][un-c2]] Others prefer editor links because they show what a button does. [E: [2025][un-c3]]

### PlayCanvas

The closest technical relative: a browser engine with JavaScript and an online editor.

- Script settings are plain class members with a [`@attribute` comment][pc-attr]. Range, step, enum and title are further tags. The editor parses the source to build the input fields, but the author [must press a parse button after changes][pc-attr].
- This replaced a separate `attributes.add(...)` declaration. The [proposal][pc-1148] gives the reasons: types and defaults were declared twice, and autocompletion did not work.
- Events have [no link in the editor][pc-ev]. A script either holds a reference to the sender or uses the app as a hub, with names such as `player:move`. The docs call the hub less work and cleaner.
- Listeners must be [removed by hand when a script is destroyed][pc-ev].
- `fire()` [calls listeners immediately, one after another, and catches no errors][pc-fire]. Inference: a listener that throws stops the ones after it.
- On copying, references to entities **inside** the copied tree [are redirected to the new copies][pc-clone]; references to anything outside stay as they were.
- Overridden fields are [protected from template updates][pc-tpl] and listed in a diff view. Applying an override to the template [cannot be undone][pc-tpl].
- **Complaints**: a renamed or removed attribute left a [template difference that could not be applied][pc-382] (closed issue).

### Roblox

- Scripts sit in the object tree and reach their object through [`script.Parent`][rb-attr].
- Package copies can change [root attributes][rb-pkg] and keep those values on update. Any other edit marks the copy as modified, which [excludes it from automatic and mass updates][rb-pkg]. A beta that layers local edits over new versions was announced around October 2026. [E: [announcement][rb-beta]]
- Tags let one script serve many objects. The docs suggest this [when the same script is being added to many instances][rb-tags].
- Event handlers [run in no predictable order, and one failing does not stop the others][rb-bind].
- The recommended [deferred mode][rb-def] puts new events at the back of a queue instead of running them inside the current handler. Reasons given: performance and "strange, hard-to-diagnose bugs". Events that keep triggering each other are cut off at a depth of 10.
- [Script capabilities][rb-cap] (experimental) limit what the scripts in a container may do. Errors name the action and the missing capability. References to objects outside the container arrive as `nil`.
- **Complaints**: false "modified" marks and customised copies that miss updates. [E: [staff thread][rb-c1]]

### Source engine and its editor Hammer

- An entity class declares **inputs** (what it can do) and **outputs** (what can happen to it). A link has [five fields: target name, input, parameter, delay, number of times to fire][src-out].
- Names are resolved when the event is delivered. One name can match [many entities, a trailing `*` works as a wildcard][src-match], and a class name is the fallback. `!activator` and `!caller` [stand for whoever started the chain and whoever sent this event][src-proc].
- All links go through [one queue sorted by time][src-queue]; equal times keep their order. The queue restarts after each event. Inference: two entities that trigger each other without a delay would never finish, as the loop has no limit.
- Conditions are entities too: [`logic_branch`][src-logic] holds a yes/no value and fires `OnTrue` or `OnFalse`; `logic_branch_listener` combines several; there are also counters, comparisons and timers.
- Script meets events in one place: a function named [`Input<Name>` on the entity runs before the built-in input and can suppress it][src-accept].
- Debugging is built in: every event is [logged with sender, target and time][src-accept], an unknown target or input is reported (both only at developer log level 2), and a console variable draws the links in the running game.
- **Complaints**: typos and renamed targets show red in Hammer, but so do some valid links, such as wildcards and special names. [E: [Valve wiki][vdc-io]] A newer editor with the same model had the same flaw: [a rename left links dangling and its validation reported nothing][hf-620].

### Arma 3 Eden Editor

- A trigger has three code fields: **Condition**, **On Activation** and **On Deactivation**, plus an interval for checking the condition. Variables such as `thisTrigger` and `thisList` are supplied. [E: [Trigger][ar-trig]]
- Objects have an **Init** code field and can be given a unique variable name; in Init, `this` is the object. [E: [Attributes][ar-attr]]
- **Complaints**: Init code runs on every machine and again for each late joiner, which surprises authors. [E: [Multiplayer Scripting][ar-mp]] The general point also holds in single player: authors must know when and how often their code runs.

### Fortnite Creative

- Devices were first linked by channel number, now by direct links: an event on one device calls a function on another, and the link can be set from either end. [E: [Direct event binding][fn-bind]]
- Conditions are devices as well. A Conditional Button works only with its key items; an Attribute Evaluator passes a signal on as "pass" or "fail". [E: [button][fn-button], [evaluator][fn-eval]] The first is our key card door as a ready-made part.
- A Channel device brings the hub back for islands with tangled wiring. [E: [Channel devices][fn-chan]] Inference: direct links read well in small numbers, and many-to-many needs a hub.

### GDevelop

- A rule is a [list of conditions and a list of actions][gdv-ev]. A condition also [selects the instances][gdv-pick] that the actions affect, which the docs call a common source of confusion.
- Because rules are checked every frame, "do it once" needs an extra **Trigger once** condition, which [is not evaluated per instance][gdv-once]: if one enemy notices the player, a second one no longer reacts. Users [asked for a fix][gdv-2591]; a commenter objected that it would break existing games.
- JavaScript can be embedded as [a block between rules][gdv-js].

## Patterns that fit k-bot

These are options for #156 and #157, not decisions.

### Objects and copies

- **Container with parts.** Common properties (id, name, position, tags) on every object, the rest from its kind. All tools here do some form of this.
- **Copies store differences only**, with a visible mark and a revert for each changed property. Restricting overrides to declared settings, as Roblox does with attributes, avoids most of the merge problems.
- **Code belongs to the template, settings to the copy.** In Roblox, a changed script cuts the copy off from updates. If a copy needs different code, "make this its own template" is the simple way out.
- **On copying a group, redirect inner links** to the new copies and keep outer ones, as PlayCanvas does. A copied button-and-door pair then works on its own.

### Events and actions

- **Two separate lists per kind**: events it can send ("noticed the android") and actions it can carry out ("open"). Source and Fortnite do this. A button, object code and later an AI can all call the same action, and the editor can offer valid choices instead of free text.
- **Links as data**: sender, event, receiver, action, parameters, optional delay. They can be drawn, checked and saved without running code.
- **A second route by tag** for one-to-many, such as an alarm that reaches all sirens. A tag as a possible *receiver* of a link covers this without a separate system.
- **Every event names its sender and its originator**, like `!caller` and `!activator`. A card check needs to know who pressed the button.
- **A queue with a limit**: handle events in a fixed order, put new ones at the back, and stop with a readable error after a set number per Simulation Step. This keeps runs repeatable and ends endless loops. The price is that a sender cannot see the result of its event in the same line of code.

### Conditions

Three places are proven:

| Place | Used by | Good for | Weakness |
|---|---|---|---|
| On the link or trigger | Eden, GDevelop | "Only with the key card" | Complex logic becomes cramped |
| In an object | Source (`logic_branch`), Fortnite (Conditional Button) | A button that stays inactive without the card | Reason is not visible at the link |
| In code | Godot, Unity, PlayCanvas, Roblox | Everything else | Invisible to the editor |

Whichever is chosen, react to a **change** ("has just noticed") rather than checking a state every frame, and keep that memory per object. Otherwise GDevelop's "Trigger once" problem returns.

### Code and its settings

- **One declaration per setting**, next to the code, from which the editor builds its input field: name, type, default, range, and references to other objects. PlayCanvas moved from two declarations to one. Read it again on every save rather than by button.
- **Named handlers** such as "when noticed" rather than subscriptions in code. The game attaches and removes them itself, so no listeners leak, and the editor can list what an object reacts to.
- **Isolation points the same way.** Code running apart from the page cannot hold live objects, only ids and messages (inference). Handlers, actions and links as data already have that shape; direct access through `script.Parent` does not.
- **An error in one handler must not stop the others**, and should name the object, the handler and the line.

### Keeping links intact

- **Refer to objects by a fixed id and show the name.** Renaming is then harmless. Events, actions and settings are still named in code, so removing one that is in use should give a visible warning.
- **Check the whole Mission** for links without a receiver, on save and before trying it out.
- **Show the traffic**: a log of event, sender, receiver and result, including "nobody reacted" and "condition not met". Source has had this for decades, and it answers the most common question: why does nothing happen?

### Better left out

- A full visual programming language. Links and conditions cover simple cases, code the rest.
- Nested templates with overrides on several levels, until a real Mission needs them.
- Wildcards in names. Tags do the same job and survive renaming.

## Gaps

- The Unity Manual, Valve wiki, Bohemia wiki, Epic docs and Roblox forum were not reachable; everything marked [E] should be opened before a decision rests on it.
- Complaints show what people report, not how common it is. "Most widespread" means it turned up in the most tools here (Godot, Unity, PlayCanvas, Source-style editors).
- No tool was tried out hands-on.

[gd-key]: https://github.com/godotengine/godot-docs/blob/4b5219c85ad279a3d6a86a7ba95b308c9f686c93/getting_started/introduction/key_concepts_overview.rst
[gd-inst]: https://github.com/godotengine/godot-docs/blob/4b5219c85ad279a3d6a86a7ba95b308c9f686c93/getting_started/step_by_step/instancing.rst
[gd-sig]: https://github.com/godotengine/godot-docs/blob/4b5219c85ad279a3d6a86a7ba95b308c9f686c93/getting_started/step_by_step/signals.rst
[gd-groups]: https://github.com/godotengine/godot-docs/blob/4b5219c85ad279a3d6a86a7ba95b308c9f686c93/tutorials/scripting/groups.rst
[gd-org]: https://github.com/godotengine/godot-docs/blob/4b5219c85ad279a3d6a86a7ba95b308c9f686c93/tutorials/best_practices/scene_organization.rst
[gd-exp]: https://github.com/godotengine/godot-docs/blob/4b5219c85ad279a3d6a86a7ba95b308c9f686c93/tutorials/scripting/gdscript/gdscript_exports.rst
[gd-10644]: https://github.com/godotengine/godot-proposals/issues/10644
[un-event]: https://github.com/Unity-Technologies/UnityCsReference/blob/0b5e4793185fd48e2c5971e0975df8005981fd96/Runtime/Export/UnityEvent/UnityEvent.cs#L379-L487
[un-drawer]: https://github.com/Unity-Technologies/UnityCsReference/blob/0b5e4793185fd48e2c5971e0975df8005981fd96/Editor/Mono/Inspector/UnityEventDrawer.cs#L354-L366
[un-over]: https://docs.unity3d.com/Manual/PrefabInstanceOverrides.html
[un-var]: https://docs.unity3d.com/Manual/PrefabVariants.html
[un-former]: https://docs.unity3d.com/ScriptReference/Serialization.FormerlySerializedAsAttribute.html
[un-c1]: https://forum.unity.com/threads/major-always-bydesign-refactoring-renaming-functions-missing-references-and-no-console-warning.915914
[un-c2]: https://discussions.unity.com/t/adding-functions-in-the-inspector-events-is-a-bad-behaviour-creates-huge-problems-for-refactoring/706448
[un-c3]: https://discussions.unity.com/t/topic/1684392
[pc-attr]: https://github.com/playcanvas/developer-site/blob/ea518d9b7a61afc5292c17b805fcea5ca8892c5e/docs/user-manual/scripting/script-attributes/esm.md
[pc-ev]: https://github.com/playcanvas/developer-site/blob/ea518d9b7a61afc5292c17b805fcea5ca8892c5e/docs/user-manual/scripting/events.md
[pc-tpl]: https://github.com/playcanvas/developer-site/blob/ea518d9b7a61afc5292c17b805fcea5ca8892c5e/docs/user-manual/editor/templates/index.md
[pc-fire]: https://github.com/playcanvas/engine/blob/c76b6ff5c608484d46be0047803697ef97634b68/src/core/event-handler.js
[pc-clone]: https://github.com/playcanvas/engine/blob/c76b6ff5c608484d46be0047803697ef97634b68/src/framework/entity.js#L850-L900
[pc-1148]: https://github.com/playcanvas/editor/issues/1148
[pc-382]: https://github.com/playcanvas/editor/issues/382
[rb-attr]: https://github.com/Roblox/creator-docs/blob/589c6d4227f1c89145ba8735f279362ae51233cc/content/en-us/scripting/attributes.md
[rb-pkg]: https://github.com/Roblox/creator-docs/blob/589c6d4227f1c89145ba8735f279362ae51233cc/content/en-us/projects/assets/packages.md
[rb-tags]: https://github.com/Roblox/creator-docs/blob/589c6d4227f1c89145ba8735f279362ae51233cc/content/en-us/reference/engine/classes/CollectionService.yaml
[rb-bind]: https://github.com/Roblox/creator-docs/blob/589c6d4227f1c89145ba8735f279362ae51233cc/content/en-us/scripting/events/bindable.md
[rb-def]: https://github.com/Roblox/creator-docs/blob/589c6d4227f1c89145ba8735f279362ae51233cc/content/en-us/scripting/events/deferred.md
[rb-cap]: https://github.com/Roblox/creator-docs/blob/589c6d4227f1c89145ba8735f279362ae51233cc/content/en-us/scripting/capabilities.md
[rb-beta]: https://devforum.roblox.com/t/studio-beta-package-overrides-and-usability-improvements/4936628
[rb-c1]: https://devforum.roblox.com/t/you-should-use-packages-yes-you/3182086
[src-out]: https://github.com/ValveSoftware/source-sdk-2013/blob/93cc9fd08e7fcf31c91429bedf205f4d369eadea/src/game/server/entityoutput.h#L24-L48
[src-match]: https://github.com/ValveSoftware/source-sdk-2013/blob/93cc9fd08e7fcf31c91429bedf205f4d369eadea/src/game/server/baseentity.cpp#L3450-L3486
[src-proc]: https://github.com/ValveSoftware/source-sdk-2013/blob/93cc9fd08e7fcf31c91429bedf205f4d369eadea/src/game/server/entitylist.cpp#L515-L560
[src-queue]: https://github.com/ValveSoftware/source-sdk-2013/blob/93cc9fd08e7fcf31c91429bedf205f4d369eadea/src/game/server/cbase.cpp#L950-L1086
[src-logic]: https://github.com/ValveSoftware/source-sdk-2013/blob/93cc9fd08e7fcf31c91429bedf205f4d369eadea/src/game/server/logicentities.cpp#L2174-L2840
[src-accept]: https://github.com/ValveSoftware/source-sdk-2013/blob/93cc9fd08e7fcf31c91429bedf205f4d369eadea/src/game/server/baseentity.cpp#L4348-L4475
[vdc-io]: https://developer.valvesoftware.com/wiki/Inputs_and_Outputs
[hf-620]: https://github.com/saworbit/hammerforge/issues/620
[ar-trig]: https://community.bistudio.com/wiki/Eden_Editor:_Trigger
[ar-attr]: https://community.bistudio.com/wiki/Eden_Editor:_Setting_Attributes
[ar-mp]: https://community.bistudio.com/wiki/Multiplayer_Scripting
[fn-bind]: https://dev.epicgames.com/documentation/en-us/fortnite/getting-started-with-direct-event-binding-in-fortnite-creative
[fn-chan]: https://dev.epicgames.com/documentation/en-us/fortnite/using-channel-devices-in-fortnite-creative
[gdv-ev]: https://github.com/GDevelopApp/GDevelop-documentation/blob/596a3be4e3d75cb77d32a00bf2a9597d60f6d5bc/docs/gdevelop5/events/index.md
[gdv-pick]: https://github.com/GDevelopApp/GDevelop-documentation/blob/596a3be4e3d75cb77d32a00bf2a9597d60f6d5bc/docs/gdevelop5/events/object-picking/index.md
[gdv-once]: https://github.com/GDevelopApp/GDevelop-documentation/blob/596a3be4e3d75cb77d32a00bf2a9597d60f6d5bc/docs/gdevelop5/all-features/advanced-conditions/trigger-once/index.md
[gdv-js]: https://github.com/GDevelopApp/GDevelop-documentation/blob/596a3be4e3d75cb77d32a00bf2a9597d60f6d5bc/docs/gdevelop5/events/js-code/index.md
[gdv-2591]: https://github.com/4ian/GDevelop/issues/2591
[fn-button]: https://dev.epicgames.com/documentation/en-us/fortnite/using-conditional-button-devices-in-fortnite-creative
[fn-eval]: https://dev.epicgames.com/documentation/fortnite/using-attribute-evaluator-devices-in-fortnite-creative?lang=en-US
