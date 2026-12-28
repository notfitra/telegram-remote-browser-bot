# Agent rules

## Language and i18n (strict)

- Every feature addition or change: all user-facing text must be localized through i18n.
- Never hardcode natural-language user-facing text in UI, bot replies, or API responses. This includes Indonesian, English, or any other language.
- Use `t(lang, key, params)` for bot messages and `data-i18n` / `t()` in the Mini App.
- Add the key to **all 23 locale files** in `src/i18n/locales/`. English (`en.ts`) is the source of truth; Indonesian (`id.ts`) is required. Do not ship a new user-facing key with only English/Indonesian; every feature change must cover all 23 languages. Missing keys may fall back to English only for existing keys, not for new user-facing features.
- Logs and errors should be technical English/neutral unless the message is shown to the user. User-facing logs/messages must use i18n.
- Before commit/PR, review the diff for hardcoded natural-language strings. If any are found, fix them before merging.

## Image build and push

- Never run `podman push` or push images from local Podman.
- Build/push images through GitHub Actions (`.github/workflows/build-and-push.yml`) on push to `main`/`master` or tags.
- For local testing, build `fitra17/tg-remote-browser-bot:nonroot-test` and use a compose override; do not treat it as published `latest`.
- `./start.sh` pulls Docker Hub `latest`; do not use it to test local image fixes.
- To verify published `latest`: pull it and check `User=pwuser`, `chromiumSandbox: true`, and no `--no-sandbox` in the app dist.
- Do not print secrets from `.env`; keep `.env` mode `600`.

## Change and merge workflow

- Always use a feature branch and open a pull request. Do not commit/push directly to `main`.
- Always inspect the PR diff/compare before merging (`gh pr view`, `gh pr diff`, base..head).
- Wait for the required CI/build checks to complete successfully.
- If any CI/build check fails, do not merge; fix the issue and push again.
- Merge to `main` only after CI/build passes and the PR is mergeable.
- After merge, verify the GitHub build/push workflow succeeded and the published `latest` digest/tag is current.

## User shorthand: "push"

When the user says "push", treat it as the full delivery sequence, not just a push:

1. `git push` the feature branch.
2. Merge the pull request.
3. Wait for the CI status.
4. If it passes: squash and merge, then delete the branch.
5. Switch the local checkout to `main`.
6. If CI is not green, stop and report; do not merge.

Do not end the turn after pushing or after opening the PR when the user said "push".

## Current non-root/Chrome fix

- App runs as `1001(pwuser)`; Mongo runs as `999(mongodb)`.
- `Containerfile` sets `USER pwuser` and owns `/data/profiles`.
- `compose.yaml` sets app `1001:1001` and Mongo `999:999`.
- Chrome: remove `--no-sandbox` and set `chromiumSandbox: true`; Playwright otherwise re-adds `--no-sandbox`.
- Mongo root credentials come from `.env`; this is still root Mongo, not a dedicated app DB user.

## Execution rules

- Do not use Python (`python`, `python3`, `py`) for repository edits, checks, or scripts.
- Use Node.js, shell tools, or the provided edit tools instead.
- Prefer small Node scripts over long heredocs.
- No Python (`python`, `python3`, `py`) for any repo execution, edit, check, or script, including heredocs and one-off commands.