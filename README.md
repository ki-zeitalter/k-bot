# k-bot

A non-commercial 3D browser game about a security android, inspired by The Murderbot Diaries.

**This is an unofficial fan project.** It is not affiliated with or endorsed by Martha Wells, the publishers of the books, or Apple. World, names and main character are our own.

**Some of the art is AI-generated.** [CREDITS.md](CREDITS.md) lists who and what made each asset.

## Run it

You need Node.js 26.

```bash
npm install
npm run dev
```

`npm run check` runs all checks except the browser tests, `npm run check:all` includes them. Neither runs the tests of the software factory and the other tooling in `scripts/`: after a change to these, run `npm run check:factory` as well.

## Documentation

- [Glossary](GLOSSARY.md): the terms used in code, issues and docs
- [Assets](docs/assets.md): how to add a model, texture, image or sound
- [Agent Dev Container](docs/agent-container.md): where coding agents work
- [Software factory](docs/software-factory.md): how agents build tickets on their own
- [Decisions](docs/adr/): why things are the way they are

## Licences

- **Code**: [MIT](LICENSE)
- **Assets**, everything in `assets/`: [CC BY-NC-SA 4.0](assets/LICENSE), except where the `asset.json` of an asset names another licence
