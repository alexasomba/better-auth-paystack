# Contributing to better-auth-paystack

Use a [bug report, feature request, or integration request](https://github.com/alexasomba/better-auth-paystack/issues/new/choose). Report vulnerabilities [privately](https://github.com/alexasomba/better-auth-paystack/security/advisories/new).

## Local checks

Use the Node.js version in `.node-version` and the pnpm version in `package.json`.

```sh
vp install
vp pack
vp check
vp test
```

Run `pnpm starter:check` when changing examples or the creator.

## Release notes and versioning

Put a short, user-facing summary in the pull request's **Release notes** section. When squash-merging, use a [Conventional Commit](https://www.conventionalcommits.org/) subject that describes the change. Use `fix:` for a patch, `feat:` for a minor, and `feat!:` or a `BREAKING CHANGE:` footer for a breaking change. Use `docs:` or `chore:` for changes that do not need a release. For breaking changes, include the migration step in the commit body.

[Release Please](https://github.com/googleapis/release-please) reads the squash commit history and opens the version and changelog PR. Copy any release-note detail needed by downstream users into the squash commit body. Review the generated changelog before merging the release PR. The existing release workflow publishes the package and attaches starter archives.
