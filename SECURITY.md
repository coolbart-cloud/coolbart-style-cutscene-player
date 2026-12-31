# Security Policy

## Supported versions

This project is an early-stage research project; only the latest `main` branch is supported.

## Reporting a vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use GitHub's private vulnerability reporting: go to the repository's
**Security** tab → **Report a vulnerability**. Please include:

- a description of the problem and its impact,
- steps to reproduce,
- the version / commit you tested.

You can expect an acknowledgement within a few days.

## Scope

This is a local, self-hosted tool (Node.js server + browser pages). It does not
ship or operate any hosted service. Keep in mind when running it:

- The server binds to `0.0.0.0:${DEPLOY_RUN_PORT}` by default — do not expose it to
  untrusted networks without placing it behind your own access control.
- Optional LLM features use API keys you configure locally. Never commit keys,
  `.env` files, or `api-config.json` (they are already in `.gitignore`).
