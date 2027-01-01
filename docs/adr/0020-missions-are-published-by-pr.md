# 0020. Missions Are Published by PR, Without a Server

A Mission is published by adding its file to `missions/` in a PR. There is no server, no login and no upload in the game. A backend will come later, because the AI needs one. Until then, GitHub already does what Mission sharing needs: it knows who submits a Mission, the code owner approves each one, and nothing has to be run or paid for.

- **The Mission Editor still knows nothing about Git** (ADR 0017). It saves the Mission file and, if the author wants one, a preview image, which lies beside it under the same name. A guide explains how to upload both on GitHub's website.
- **Publishing again replaces the Mission.** Its id stays the same, and the check refuses two Missions with one id. Only the original author should change a Mission; everyone else publishes a duplicate, which names its original. The code owner decides in the PR, because the author name in the file proves nothing.
- **Anyone can ask in an issue to have a Mission removed.** Removing deletes its files by PR, but they stay in the Git history.
- **Mission files are under MIT**, like the game, because they contain copies of its Object Definitions. Preview images show our Assets and have their licence.
- **The check refuses Mission files above 5 MB.** This protects the repo and says nothing about how large a Mission may be in the game (ADR 0019).
- **The game is not hosted.** To play, people clone the repo and start it themselves.

## Considered Options

- **A server of our own with a login**: anyone could publish without knowing GitHub, but we would have to run it, pay for it and watch what strangers upload, before anyone has built a Mission.
- **Hosting the game as static files**, for example on GitHub Pages: links to Missions would work for everyone. We decide about hosting together with the backend.
- **A "Publish" button that opens the PR**: easier for authors, but the Mission Editor would need access to their GitHub accounts.

## Consequences

- Authors need a GitHub account, and a Mission appears only once the code owner has merged it.
- As long as every published Mission is in the repo, we can find and repair all of them. So the promise of ADR 0014 to keep everything that Missions rely on starts only when they are published elsewhere.
- A later server can take over the files as they are.
