# Security rules

## Docker Hub

1. Never log in to Docker Hub with Podman (`podman login docker.io`). Do not store Docker Hub credentials in local Podman config or shell history.
2. Never push images to Docker Hub from Podman (`podman push`). Build and push only through GitHub Actions so credentials stay in GitHub Secrets and are not exposed on local machines.

## Build and push flow

- Image builds/pushes must run in GitHub Actions (`build-and-push.yml`) on push to `main`/`master` or tags.
- Local images such as `fitra17/tg-remote-browser-bot:nonroot-test` are test-only. Do not push them to Docker Hub.
- Verify published `latest` by pulling/inspecting it; no local Docker Hub login is needed for public images.
- Keep `.env` mode `600`; never print secrets in chat or logs.

## PR and merge

- Always use a feature branch and a pull request; do not commit/push directly to `main`.
- Compare the PR diff before merging.
- Wait for CI/build checks to finish successfully. If any check fails, do not merge; fix and push again.
- Merge to `main` only after CI/build passes and the PR is mergeable.