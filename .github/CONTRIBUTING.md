# Contributing to CAR Dash

Please open an issue for a bug or proposed feature, then submit a focused pull request against `main`. Include the problem, the resulting behavior, and how you verified it. Support and review depend on maintainer availability.

## Local checks

Use Node.js 24. See the [README](../README.md) for setup and configuration.

```sh
npm ci
npm test
```

For application changes, build the Docker image and check `/healthz`, the Access boundary, and the affected staff or administrator workflow with disposable data.

Keep `package-lock.json` in sync with dependency changes. Update documentation when behavior or configuration changes.

## Data and security

Do not commit Access tokens, tenant configuration, staff inventories, SQLite databases, or backups. Use synthetic data and redact logs and screenshots. Report vulnerabilities privately using the [security policy](SECURITY.md).

## Community and license

Follow the [code of conduct](CODE_OF_CONDUCT.md). Contributions are provided under the repository's [MIT License](../LICENSE).
