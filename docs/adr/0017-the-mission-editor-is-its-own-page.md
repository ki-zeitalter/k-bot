# 0017. The Mission Editor Is Its Own Page and Runs Missions Itself

The Mission Editor is a page of its own in this project, beside the game's page. Both use one shared piece of code to run a Mission, so what an author tries out behaves as it will for players, and players never download the editor. The editor consists of static files and needs no server.

- **Trying out happens in the editor.** Each start runs a fresh copy of the Mission, unsaved changes included. Stopping throws away everything that happened in the game, and nothing can be edited while it runs.
- **Mission files are the real way of saving.** The browser keeps every change as a Draft, but only as protection against loss: Drafts exist in one browser and vanish with its data. Chrome and Edge can write back to the opened file; Firefox and Safari can only download a new one.
- **The id decides what is the same Mission.** Saving under another file name keeps it, and only duplicating gives a new one. If an opened file and a Draft of the same Mission disagree, the author chooses; the editor never overwrites silently. Only one tab at a time can edit a Draft.
- **The game's own Missions are files in `missions/`**, added by PR like any other change. The editor knows nothing about Git.
- **Every Asset in `assets/` is on offer**, except those whose `asset.json` marks them as not for Missions.

## Considered Options

- **The editor as part of the game's page**: switching from playing to editing anywhere, but the two would get entangled, and every player would load the code editor.
- **Trying out in the game's page**, in a second tab: no need to run a Mission in the editor, but the author would have to hand over unsaved changes, and could not jump from a mistake in the log to the code.
- **Editing while the Mission runs**: if the changes are lost on stopping, authors lose work by accident. If they stay, it is unclear what happens to Object Code that is waiting.
- **Keeping Missions only in the browser**: the same in every browser, but clearing its data would delete them, and they could not be passed on or added to the repo.

## Consequences

- The code that runs a Mission must be able to start, stop and start again on one page without leaving anything behind.
- Once Missions are published outside this repo, every Asset on offer has to stay (ADR 0014). Mark an Asset as not for Missions before that, not after.
