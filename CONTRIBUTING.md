# Contributing

Thanks for your interest in Coolbart-style Cutscene Player (盒子剪辑台). This is an early-stage, actively developed research project, and contributions are welcome in any of these forms:

- **Bug reports** — if the workbench behaves differently from what the docs say.
- **Feature ideas** — shot-language features, film-reference presets, UI improvements.
- **Documentation** — fixes, clarifications, and English translations (most docs are currently Chinese).
- **Code** — bug fixes and small, well-scoped features.

## Before you start

- For anything larger than a typo, please **open an issue first** so the design can be discussed before you spend time on a pull request.
- If you are reporting a bug, include: what you did, what you expected, what happened, your Node.js version, browser, and — if relevant — console output or a screenshot.

## Development setup

Requirements: **Node.js ≥ 18**. The project has **zero npm dependencies** (Three.js r160 and MediaPipe are vendored under `盒子剪辑台/vendor/`) — do not add a dependency if a small local module can do the job.

```bash
cd 盒子剪辑台
DEPLOY_RUN_PORT=5010 node server.mjs
# open http://localhost:5010/
```

Run the self-test before and after your change:

```bash
node 盒子剪辑台/判据/selftest-5010.mjs
# → === 自检通过：7 页面 / 18 模块 / 3 API / 1 转换链路 ===
```

Notes:

- The server must be started from inside `盒子剪辑台/`; `盒子剪辑台/` and `蓝图资产库/` must stay siblings with these exact names.
- The macro language is the single source of truth of a project: every UI action edits the node tree, and `exportMacroLanguage()` is the serialization exit. Please keep it that way.
- Behaviour changes should come with an assertion under `盒子剪辑台/判据/` (the registry is `判据/manifest.json`), following the existing style.
- UI strings are bilingual: add new labels to the Chinese/English dictionary in `盒子剪辑台/js/ui-dict.json` rather than inlining text.
- Docs are primarily Chinese; an English summary in `README.md` is kept in sync with `README.zh-CN.md`.

## Pull requests

1. Keep the change focused; one topic per PR.
2. Describe **why** the change is needed, and how you verified it (commands, screenshots).
3. Do not commit secrets, private keys, API keys, `.env` files, or large model weights — see `.gitignore`.
4. By submitting a pull request you agree that your contribution is licensed under the [MIT License](LICENSE).

## Community

- Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
- Security issues: see [SECURITY.md](SECURITY.md).
