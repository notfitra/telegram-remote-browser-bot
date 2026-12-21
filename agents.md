# Agent rules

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

## Current non-root/Chrome fix

- App runs as `1001(pwuser)`; Mongo runs as `999(mongodb)`.
- `Containerfile` sets `USER pwuser` and owns `/data/profiles`.
- `compose.yaml` sets app `1001:1001` and Mongo `999:999`.
- Chrome: remove `--no-sandbox` and set `chromiumSandbox: true`; Playwright otherwise re-adds `--no-sandbox`.
- Mongo root credentials come from `.env`; this is still root Mongo, not a dedicated app DB user.