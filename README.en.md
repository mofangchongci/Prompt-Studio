![Prompt Studio](docs/cover.svg)

# Prompt Studio

[简体中文](README.md)　·　**English**　·　[Setup](docs/SETUP.md)　·　[Privacy](PRIVACY.md)

Write image prompts, illustrate a story one scene at a time, or bring a character into a conversation. This Windows desktop workspace connects your preferred text and vision services to ComfyUI.

![Character chat](docs/character.png)

## Three ways to create

- **Single image** — Paste a reference, switch prompt editions, compare results and inpaint selected areas.
- **Story** — Set a writing style, continue a passage, turn selected text into a storyboard and insert illustrations.
- **Character chat** — Import a character card, lorebook and regex rules. Customize four choices and read scene by scene.

Try this opening in Story mode. *After the rain, a courier opens the hilltop observatory and finds an extra star on every chart.*

V1 uses general writing rules. V2 emphasizes illustration, V3 explores photography and V4 focuses on cinematic storytelling.

## Run locally

Use Windows x64, Node.js 24 and npm. Run `npm ci` followed by `npm start`. Alternatively, extract the Windows preview and open **Prompt Studio Public.exe**. Select English in the setup guide. Configure an AI provider, then connect ComfyUI when you want to render images.

Run `npm test` and `npm run test:ui` to check the app with simulated services. Use `npm run build:windows` to build the desktop folder with the Windows .NET Framework compiler. Optional local pose detection requires `npm run setup:pose` before building.

![Story studio](docs/story.png)

The preview includes workflow templates. Supply your own compatible weights and custom nodes. Screenshots use a clean profile without connected AI or rendering services.

[Third-party notices](THIRD_PARTY.md) · [Contributing](CONTRIBUTING.md)
