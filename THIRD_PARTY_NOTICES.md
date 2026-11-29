# Third-party notices

ScopeLace itself is licensed under AGPL-3.0-only (see LICENSE). The production dependencies below are used under their own licences. Development-only tools (test runners, linters, type checkers) are not shipped and are not listed. No third-party security tool and no AI model is included in ScopeLace.

This list was generated from the lockfile on 2026-11-30 with `pnpm licenses list --prod` for the API, dashboard and core packages. The release workflow attaches a full SBOM (`scopelace.spdx.json`) to every release, which is the authoritative list for that release. Each package's own licence text is in its package in the release bundle's `node_modules`.

Total: 269 package versions.

## Summary

| Licence | Packages |
| --- | ---: |
| MIT | 154 |
| Apache-2.0 | 86 |
| ISC | 18 |
| BSD-3-Clause | 4 |
| 0BSD | 2 |
| OFL-1.1 | 2 |
| (MIT OR WTFPL) | 1 |
| Unlicense | 1 |
| (BSD-2-Clause OR MIT OR Apache-2.0) | 1 |

## MIT

`@babel/runtime@7.29.14`, `@borewit/text-codec@0.2.3`, `@dagrejs/dagre@3.1.3`, `@dagrejs/graphlib@4.0.6`, `@lukeed/csprng@1.1.0`, `@nestjs/common@12.5.1`, `@nestjs/core@12.5.1`, `@nestjs/platform-express@12.5.1`, `@remix-run/route-pattern@0.22.1`, `@stablelib/base64@1.0.1`, `@standard-schema/spec@1.1.0`, `@tanstack/query-core@5.108.0`, `@tanstack/react-query@5.108.0`, `@tokenizer/inflate@0.6.1`, `@tokenizer/token@0.3.0`, `@types/d3-color@3.1.0`, `@types/d3-drag@3.0.7`, `@types/d3-interpolate@3.0.4`, `@types/d3-selection@3.0.12`, `@types/d3-transition@3.0.9`, `@types/d3-zoom@3.0.9`, `@xyflow/react@13.0.2`, `@xyflow/system@1.0.0`, `accepts@2.0.0`, `agent-base@7.1.4`, `append-field@1.0.0`, `base64-js@1.5.1`, `better-sqlite3@12.11.1`, `bignumber.js@9.3.1`, `bindings@1.5.0`, `bl@4.1.0`, `body-parser@2.4.0`, `bowser@2.15.1`, `buffer@5.7.1`, `busboy@1.6.0`, `bytes@3.1.2`, `call-bind-apply-helpers@1.0.2`, `call-bound@1.0.4`, `classcat@5.0.5`, `content-disposition@2.0.1`, `content-type@2.1.0`, `cookie-es@3.1.1`, `cookie-signature@1.2.2`, `cookie@0.7.2`, `cors@2.8.6`, `data-uri-to-buffer@4.0.1`, `debug@4.4.3`, `decompress-response@6.0.0`, `deep-extend@0.6.0`, `depd@2.0.0`, `dunder-proto@1.0.1`, `ee-first@1.1.1`, `encodeurl@2.0.3`, `end-of-stream@1.4.5`, `es-define-property@1.0.1`, `es-errors@1.3.0`, `es-object-atoms@1.1.2`, `escape-html@1.0.3`, `etag@1.8.1`, `express@5.3.0`, `extend@3.0.2`, `fast-safe-stringify@2.1.1`, `fetch-blob@3.2.0`, `file-type@22.3.0`, `file-uri-to-path@1.0.0`, `finalhandler@2.1.1`, `formdata-polyfill@4.0.10`, `forwarded@0.2.0`, `fresh@2.0.0`, `fs-constants@1.0.0`, `function-bind@1.1.2`, `get-intrinsic@1.3.0`, `get-proto@1.0.1`, `github-from-package@0.0.0`, `gopd@1.2.0`, `has-symbols@1.1.0`, `hasown@2.0.4`, `html-to-image@1.11.13`, `http-errors@2.0.1`, `https-proxy-agent@7.0.6`, `iconv-lite@0.7.3`, `ipaddr.js@1.9.1`, `is-promise@4.0.0`, `json-bigint@1.0.0`, `json-schema-to-ts@3.1.1`, `jwa@2.0.1`, `jws@4.0.1`, `load-esm@1.0.3`, `math-intrinsics@1.1.0`, `media-typer@0.3.0`, `media-typer@1.1.1`, `merge-descriptors@2.0.0`, `mime-db@1.52.0`, `mime-db@1.54.0`, `mime-types@2.1.35`, `mime-types@3.0.2`, `mimic-response@3.1.0`, `minimist@1.2.8`, `mkdirp-classic@0.5.3`, `ms@2.1.3`, `multer@2.5.0`, `napi-build-utils@2.0.0`, `negotiator@1.1.0`, `node-abi@3.101.0`, `node-domexception@1.0.0`, `node-fetch@3.3.2`, `object-assign@4.1.1`, `object-inspect@1.14.0`, `on-finished@2.4.2`, `parseurl@1.3.3`, `path-to-regexp@8.4.2`, `prebuild-install@7.1.3`, `proxy-addr@2.0.8`, `pump@3.0.4`, `range-parser@1.3.0`, `raw-body@3.0.2`, `react-compiler-runtime@1.0.0`, `react-dom@19.3.1`, `react-router@8.5.2`, `react@19.3.1`, `readable-stream@3.6.2`, `router@2.3.0`, `safe-buffer@5.2.1`, `safer-buffer@2.1.2`, `scheduler@0.28.0`, `send@1.2.1`, `serve-static@2.2.1`, `side-channel-list@1.0.1`, `side-channel-map@1.0.1`, `side-channel-weakmap@1.0.2`, `side-channel@1.1.1`, `simple-concat@1.0.1`, `simple-get@4.0.1`, `standardwebhooks@1.3.0`, `statuses@2.0.2`, `streamsearch@1.1.0`, `string_decoder@1.3.0`, `strip-json-comments@2.0.1`, `strtok3@10.8.0`, `tar-fs@2.1.5`, `tar-stream@2.2.0`, `toidentifier@1.0.1`, `token-types@6.2.0`, `ts-algebra@2.0.0`, `type-is@1.6.18`, `type-is@2.1.0`, `uid@2.0.2`, `uint8array-extras@1.6.0`, `unpipe@1.0.0`, `util-deprecate@1.0.2`, `vary@1.1.2`, `web-streams-polyfill@3.3.3`, `zod@4.6.7`, `zustand@5.1.0`

## Apache-2.0

`@anthropic-ai/bedrock-sdk@1.1.3`, `@anthropic-ai/foundry-sdk@1.1.1`, `@anthropic-ai/sdk@1.14.0`, `@anthropic-ai/vertex-sdk@1.1.3`, `@aws-crypto/crc32@3.0.0`, `@aws-crypto/sha256-js@4.0.0`, `@aws-crypto/util@3.0.0`, `@aws-crypto/util@4.0.0`, `@aws-sdk/client-bedrock-runtime@3.1178.0`, `@aws-sdk/core@3.981.2`, `@aws-sdk/credential-provider-cognito-identity@3.972.85`, `@aws-sdk/credential-provider-env@3.972.86`, `@aws-sdk/credential-provider-http@3.972.88`, `@aws-sdk/credential-provider-ini@3.973.32`, `@aws-sdk/credential-provider-login@3.972.94`, `@aws-sdk/credential-provider-node@3.972.99`, `@aws-sdk/credential-provider-process@3.972.86`, `@aws-sdk/credential-provider-sso@3.973.30`, `@aws-sdk/credential-provider-web-identity@3.972.92`, `@aws-sdk/credential-providers@3.1178.0`, `@aws-sdk/eventstream-handler-node@3.972.43`, `@aws-sdk/middleware-eventstream@3.972.39`, `@aws-sdk/middleware-websocket@3.972.68`, `@aws-sdk/nested-clients@3.998.5`, `@aws-sdk/signature-v4-multi-region@3.996.52`, `@aws-sdk/token-providers@3.1177.0`, `@aws-sdk/token-providers@3.1178.0`, `@aws-sdk/types@3.975.1`, `@aws-sdk/util-utf8-browser@3.259.0`, `@aws-sdk/xml-builder@3.972.43`, `@aws/lambda-invoke-store@0.3.0`, `@opentelemetry/api@1.10.0`, `@prisma/adapter-better-sqlite3@7.10.1`, `@prisma/client-runtime-utils@7.10.1`, `@prisma/client@7.10.1`, `@prisma/debug@7.10.1`, `@prisma/driver-adapter-utils@7.10.1`, `@smithy/abort-controller@2.2.0`, `@smithy/core@3.41.1`, `@smithy/credential-provider-imds@4.5.2`, `@smithy/eventstream-codec@2.2.0`, `@smithy/eventstream-serde-node@2.2.0`, `@smithy/eventstream-serde-universal@2.2.0`, `@smithy/fetch-http-handler@2.5.0`, `@smithy/fetch-http-handler@5.8.1`, `@smithy/is-array-buffer@2.2.0`, `@smithy/is-array-buffer@3.0.0`, `@smithy/middleware-endpoint@2.5.1`, `@smithy/middleware-serde@2.3.0`, `@smithy/middleware-stack@2.2.0`, `@smithy/node-config-provider@2.3.0`, `@smithy/node-http-handler@2.5.0`, `@smithy/node-http-handler@4.14.2`, `@smithy/property-provider@2.2.0`, `@smithy/protocol-http@3.3.0`, `@smithy/querystring-builder@2.2.0`, `@smithy/querystring-parser@2.2.0`, `@smithy/shared-ini-file-loader@2.4.0`, `@smithy/signature-v4@3.1.2`, `@smithy/signature-v4@5.7.5`, `@smithy/smithy-client@2.5.1`, `@smithy/types@2.12.0`, `@smithy/types@3.7.2`, `@smithy/types@4.20.0`, `@smithy/url-parser@2.2.0`, `@smithy/util-base64@2.3.0`, `@smithy/util-buffer-from@2.2.0`, `@smithy/util-buffer-from@3.0.0`, `@smithy/util-hex-encoding@2.2.0`, `@smithy/util-hex-encoding@3.0.0`, `@smithy/util-middleware@2.2.0`, `@smithy/util-middleware@3.0.11`, `@smithy/util-stream@2.2.0`, `@smithy/util-uri-escape@2.2.0`, `@smithy/util-uri-escape@3.0.0`, `@smithy/util-utf8@2.3.0`, `@smithy/util-utf8@3.0.0`, `detect-libc@2.1.2`, `ecdsa-sig-formatter@1.0.11`, `gaxios@7.3.1`, `gcp-metadata@8.1.2`, `google-auth-library@10.9.1`, `google-logging-utils@1.1.3`, `reflect-metadata@0.2.2`, `rxjs@7.8.2`, `tunnel-agent@0.6.0`

## ISC

`chownr@1.1.4`, `d3-color@3.1.0`, `d3-dispatch@3.0.2`, `d3-drag@3.0.1`, `d3-interpolate@3.0.1`, `d3-selection@3.0.1`, `d3-timer@3.0.2`, `d3-transition@3.0.2`, `d3-zoom@3.0.1`, `inherits@2.0.4`, `ini@1.3.8`, `iterare@1.2.1`, `lucide-react@1.75.0`, `once@1.4.0`, `semver@7.8.6`, `setprototypeof@1.2.0`, `wrappy@1.0.2`, `yaml@2.9.1`

## BSD-3-Clause

`buffer-equal-constant-time@1.0.1`, `d3-ease@3.0.2`, `ieee754@1.2.1`, `qs@6.17.1`

## 0BSD

`tslib@1.14.1`, `tslib@2.9.1`

## OFL-1.1

`@fontsource/ibm-plex-sans@5.2.8`, `@fontsource/jetbrains-mono@5.2.8`

## (MIT OR WTFPL)

`expand-template@2.0.3`

## Unlicense

`fast-sha256@1.3.0`

## (BSD-2-Clause OR MIT OR Apache-2.0)

`rc@1.2.8`
