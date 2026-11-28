# Compatibility and API stability

The package supports Better Auth `>=1.4.22 <2`. CI verifies the packed package on
1.4.22, 1.5.6, 1.6.35, 1.7.7, and 1.7.28. The Better Auth compatibility workflow
runs the plugin tests and TanStack tests and build at those pins plus latest.

The supported API comprises documented package exports, client actions, route
contracts, configuration, error codes, and persisted schema. Breaking changes
require a major release with migration notes. Before upgrading, review the
release notes, back up the database, and apply the generated Better Auth schema
migration on a staging copy. Use the repository's README and starter examples
for configuration and route usage.

## Payment verification

Paystack signs the exact request bytes. Configure webhook.signingKeys with secrets keyed by provider key ID before enabling the timestamped header. Keep both active keys configured during rotation. Requests carrying only the legacy header still use secretKey.
