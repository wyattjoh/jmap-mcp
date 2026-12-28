# Changelog

## [0.7.1](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.7.0...jmap-mcp-v0.7.1) (2026-12-28)


### Bug Fixes

* **jmap:** check every redirect step before requesting it ([#53](https://github.com/wyattjoh/jmap-mcp/issues/53)) ([b4b4d43](https://github.com/wyattjoh/jmap-mcp/commit/b4b4d43fc96094ab7588cbddbcb2699f08f230d1))

## [0.7.0](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.6.5...jmap-mcp-v0.7.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **jmap-mcp:** an API URL on another origin than `JMAP_SESSION_URL` is refused. If your server uses one, set `JMAP_ALLOWED_API_ORIGIN` to that origin and add its host to `--allow-net`.
* **jmap-mcp:** sending and replying need a mailbox with the drafts role.
* **jmap:** JmapConnection.client is now a JmapClient exposing api, isolated and blob from json-meta-client; calls resolve to the method result instead of a [result, meta] tuple. Exported types follow json-meta-client/rfc-types, so EmailAddress.name is required and nullable. Failures other than JMAP method errors reject with a sanitized Error.

### Features

* **jmap:** migrate to json-meta-client and harden sending and credentials ([#50](https://github.com/wyattjoh/jmap-mcp/issues/50)) ([adc6038](https://github.com/wyattjoh/jmap-mcp/commit/adc603822ad5a30bdc7c2cbd9632ed0fc7bb977f))
* support HTTP Basic auth ([#48](https://github.com/wyattjoh/jmap-mcp/issues/48)) ([8b8234a](https://github.com/wyattjoh/jmap-mcp/commit/8b8234ae6185b5a2f7a051c159716bac5f1932b4))

## [0.6.5](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.6.4...jmap-mcp-v0.6.5) (2026-09-22)


### Bug Fixes

* package workspace correctly in Docker ([0bee963](https://github.com/wyattjoh/jmap-mcp/commit/0bee9631ff8a68745390544d9aec09b05a2590af))

## [0.6.4](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.6.3...jmap-mcp-v0.6.4) (2026-04-24)


### Bug Fixes

* set fetchTextBodyValues/fetchHTMLBodyValues flags in Email.get calls ([f97a681](https://github.com/wyattjoh/jmap-mcp/commit/f97a681ec01c27898038a5b0ccedd9a6a894fd84))
* set fetchTextBodyValues/fetchHTMLBodyValues in Email.get calls ([20dd4c9](https://github.com/wyattjoh/jmap-mcp/commit/20dd4c94d7951a67daf08ea2a64d7565c868b0f4))

## [0.6.3](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.6.2...jmap-mcp-v0.6.3) (2026-04-21)


### Performance Improvements

* use compact JSON output to reduce token usage ([d97c6c4](https://github.com/wyattjoh/jmap-mcp/commit/d97c6c4b2a66d4942678a8e291239a72bd52be0e))
* use compact JSON output to reduce token usage ([f08c2fa](https://github.com/wyattjoh/jmap-mcp/commit/f08c2fadea348c0f9eec50408af966ad0e57a082))

## [0.6.2](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.6.1...jmap-mcp-v0.6.2) (2026-04-13)


### Bug Fixes

* add calculateTotal to JMAP query calls for reliable pagination ([5c85248](https://github.com/wyattjoh/jmap-mcp/commit/5c85248511cbbc4ae097a1e215e43cba1fead8ca))
* add calculateTotal to JMAP query calls for reliable pagination ([356406c](https://github.com/wyattjoh/jmap-mcp/commit/356406ca84b1e9a1de33d54ce9e1d23e798b92d9))

## [0.6.1](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.6.0...jmap-mcp-v0.6.1) (2026-04-06)


### Bug Fixes

* add required type and title fields to userConfig entries ([1c5d60c](https://github.com/wyattjoh/jmap-mcp/commit/1c5d60cde183bda50505365107d602ff4f9e5392))

## [0.6.0](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.5.0...jmap-mcp-v0.6.0) (2026-04-06)


### Features

* add userConfig for JMAP credentials in plugin manifest ([cdc352f](https://github.com/wyattjoh/jmap-mcp/commit/cdc352f16c02300b36bb7c883a6da84bf3f92a79))

## [0.5.0](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.4.0...jmap-mcp-v0.5.0) (2026-04-05)


### Features

* add Claude Code plugin with marketplace auto-publishing ([bfcc71d](https://github.com/wyattjoh/jmap-mcp/commit/bfcc71d03dc78ed34edf13d4596dc248b2cd7a30))


### Bug Fixes

* add explicit type annotations to tool callback parameters ([79c13b4](https://github.com/wyattjoh/jmap-mcp/commit/79c13b481ab017e9b7f2aaf067d2c2238e1ca528))

## [0.4.0](https://github.com/wyattjoh/jmap-mcp/compare/jmap-mcp-v0.3.0...jmap-mcp-v0.4.0) (2026-04-05)


### Features

* Add incremental email sync tools ([e28eafc](https://github.com/wyattjoh/jmap-mcp/commit/e28eafcc83372d627f551c4938859627991ebb4c))
* add incremental email sync tools (get_email_changes, get_search_updates) ([ace0f56](https://github.com/wyattjoh/jmap-mcp/commit/ace0f5622b75f32720ce734241e9cb93149ebcca))
* improve search_emails pagination clarity for AI agents ([da02d78](https://github.com/wyattjoh/jmap-mcp/commit/da02d7884f24fc1b0bd626c46fcee9441e9b76f9))
* initial implementation of JMAP MCP server ([2d11f01](https://github.com/wyattjoh/jmap-mcp/commit/2d11f01cc8773325c48de74b8b835763bff3a172))


### Bug Fixes

* added type assersion ([90f5988](https://github.com/wyattjoh/jmap-mcp/commit/90f5988450722e9ba08dabe500ee6bc8de53a233))
* **ci:** remove npm ecosystem from dependabot (unsupported for Deno) ([2ed3d13](https://github.com/wyattjoh/jmap-mcp/commit/2ed3d13ee615b64b7b04f723d43b27fa0d9bb35c))
