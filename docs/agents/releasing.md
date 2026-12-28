# Releasing

`npm run release '--' <patch|minor|major>` runs the gate, bumps the version, writes `CHANGELOG.md`, commits, tags, pushes and creates the GitHub release. The release carries no assets. Publishing the release triggers `.github/workflows/publish-npm.yml`, which builds and packs the package in a read-only job and publishes the tarball from a second job that runs no install, through npm trusted publishing (OIDC): no npm token exists anywhere, and a publish from a developer machine is not possible. The package's trusted publisher on npmjs.com names this repository and `publish-npm.yml`; renaming the workflow breaks publishing until that setting matches.

`1.0.0` was published once from the `obsidian-dev-utils` workspace, all five packages together, because each package's tooling depends on siblings that were not on npm yet. This repository releases from `1.0.1` on; the `1.0.0` tag marks where it took over.
