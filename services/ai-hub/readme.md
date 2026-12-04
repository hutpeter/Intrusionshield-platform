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
- [x] Show fixture suggestions on built-in WSIAT citations through the authenticated local demo.
- [ ] Connect registered PDFs and production Ruby identity to the classification workflow.
- [ ] Configure one approved provider and model profile on the Hub and test with fictional documents.
- [ ] Apply authenticated tenant policy, durable usage storage and an enforceable spending limit before processing customer records.
- [ ] Verify Usage Panda API and licensing. Add supplementary integration after native accounting.

## Run the local WSIAT integration

Set `RUBY_WSIAT_DEMO_PASSWORD`, start the built service, and open
`http://127.0.0.1:8796/` with username `reviewer` and that password. Open a
built-in source citation and select **Get AI Hub fixture suggestion**.
The same-origin request sends only the fictional source ID. The suggestion is
displayed for review. It does not write a document type to the register.
Without a demo password, the service runs in its original fixture API mode.
