# Ruby AI Hub MVP

The AI Hub starts with one WSIAT capability, `wsiat.document-classification`.
The local fixture adapter accepts a built-in document ID and returns a suggestion
for a reviewer to confirm. Start it with `pnpm build` and `pnpm start` from this
directory.

```sh
curl -X POST http://127.0.0.1:8796/v1/capabilities/wsiat.document-classification \
  -H 'X-Ruby-Demo-Document: clinic'
```

The loopback service uses a fixed fictional tenant. Ruby writes metadata for
successful and blocked calls to a local NDJSON file. Set `RUBY_AI_USAGE_FILE`
to choose its path. The fixture adapter incurs no provider usage.

## MVP checklist

- [x] Define the first capability and a fixture response with a reviewer confirmation requirement.
- [x] Record request ID, capability, policy version, outcome and timing in a Ruby-owned local ledger.
- [ ] Connect WSIAT's classification UI through an authenticated Ruby server route.
- [ ] Configure one approved provider and model profile on the Hub and test with fictional documents.
- [ ] Apply authenticated tenant policy, durable usage storage and an enforceable spending limit before processing customer records.
- [ ] Verify Usage Panda API and licensing. Add supplementary integration after native accounting.
