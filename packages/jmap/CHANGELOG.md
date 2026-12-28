# Changelog

## [0.2.1](https://github.com/wyattjoh/jmap-mcp/compare/@wyattjoh/jmap-v0.2.0...@wyattjoh/jmap-v0.2.1) (2026-12-28)


### Bug Fixes

* **jmap:** check every redirect step before requesting it ([#53](https://github.com/wyattjoh/jmap-mcp/issues/53)) ([b4b4d43](https://github.com/wyattjoh/jmap-mcp/commit/b4b4d43fc96094ab7588cbddbcb2699f08f230d1))

## [0.2.0](https://github.com/wyattjoh/jmap-mcp/compare/@wyattjoh/jmap-v0.1.0...@wyattjoh/jmap-v0.2.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **jmap:** an API URL on another origin than the session URL is refused. Pass `allowedApiOrigin` to `connectJmap` to allow one.
* **jmap:** sending and replying need a mailbox with the drafts role and a sending identity.
* **jmap:** JmapConnection.client is now a JmapClient exposing api, isolated and blob from json-meta-client; calls resolve to the method result instead of a [result, meta] tuple. Exported types follow json-meta-client/rfc-types, so EmailAddress.name is required and nullable. Failures other than JMAP method errors reject with a sanitized Error.

### Features

* **jmap:** migrate to json-meta-client and harden sending and credentials ([#50](https://github.com/wyattjoh/jmap-mcp/issues/50)) ([adc6038](https://github.com/wyattjoh/jmap-mcp/commit/adc603822ad5a30bdc7c2cbd9632ed0fc7bb977f))
* support HTTP Basic auth ([#48](https://github.com/wyattjoh/jmap-mcp/issues/48)) ([8b8234a](https://github.com/wyattjoh/jmap-mcp/commit/8b8234ae6185b5a2f7a051c159716bac5f1932b4))
