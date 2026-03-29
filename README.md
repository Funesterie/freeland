# freeland

Freeland is the neutral decoding layer of the Funesterie ecosystem.

It normalizes values that come from different operating systems and different transport formats so the rest of your stack can consume one clean API instead of re-implementing ad-hoc parsing everywhere.

## Why Freeland exists

- one place to decode prefixes like `json:`, `b64:`, `file:` or `nez:`
- one place to normalize Windows, Linux, Docker and CI paths
- one place to register project-specific secret or vault resolvers

In short: Freeland is the safe neutral zone where every encoded value becomes a normal runtime value again.

## Install

```bash
npm install freeland
```

`qflush` also consumes it under the alias `@funeste38/freeland`.

## Built-in concept

Freeland works around a registry of decoders keyed by prefix:

- `json:` for inline JSON payloads
- `b64:` for base64 encoded content
- `file:` for filesystem-backed values
- `nez:` for values that delegate to Nezlephant-style decoders
- any custom prefix you register yourself

## Quick example

```ts
import { registerSystem, decodeSystemValue } from "freeland";

registerSystem("json:", (raw) => JSON.parse(raw));
registerSystem("upper:", (raw) => raw.toUpperCase());

const profile = await decodeSystemValue('json:{"name":"A11"}');
const shout = await decodeSystemValue("upper:funesterie");
```

## Good fits

- env profile resolution
- secret expansion
- portable config files
- decoding values stored in files, blobs or encoded payloads

## Good next improvements

- ship a documented default decoder bundle
- expose better tracing when nested decoders fail
- add typed helpers for common env patterns
- add fixture coverage for Windows path edge cases

## Contributing

Pull requests welcome. License: MIT.
