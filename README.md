# Nokaru

A calm, low-friction health tracker for Android, built for foldables first:
food (typed, photographed or one-tap), weight with a trend line, a beginner
gym plan, and steps and workouts from Health Connect. It runs against your own
Strapi server, and Claude can read your data through a per-user MCP
connector.

> Status: early development. Expect breaking changes.

## Repository layout

| Path | What |
|---|---|
| `app/` | Expo (React Native, TypeScript) Android app |
| `server/` | Strapi 5 backend, plus `server/src/shared/` (pure TS shared with the app) |
| `design/brand/` | Logo, icon layers and exports |
| `docs/contracts/` | App↔server contracts |
| `docs/dev-environment.md` | Toolchain and device setup |
| `.github/workflows/` | CI and the signed release APK |

## Getting started

See [`docs/dev-environment.md`](docs/dev-environment.md) for the toolchain,
then `server/README.md` and `app/README.md` once they exist.

## Releases and updates

Tagged releases (`v*`) build a signed APK with GitHub Actions and attach it
to a GitHub Release. The app checks the latest release and offers a one-tap
update. You can also follow releases with
[Obtainium](https://github.com/ImranR98/Obtainium).

## License

[GNU Affero General Public License v3.0](LICENSE). Vendored third-party code
keeps its own license (see each folder's `LICENSE` or `VENDORED.md`).
