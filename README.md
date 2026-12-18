# x402-account-link

x402-account-link is a self-hosted credential vault (TypeScript, Express) for AI agents: you link an account once, its credentials are encrypted at rest with AES-256-GCM, and agents then mint scoped, expiring access tokens from the link, each mint paid per call in USDC over [x402](https://x402.org) (HTTP 402) on Base or Solana. `POST /links` costs $0.01 and returns a signed link record. `GET /links/:id/token` costs $0.002 and returns a scoped token in the response body.

It is self-contained: no third-party API and no key is needed to run it. Be precise about what it is, though. It stores a credential object you give it and issues HMAC-signed tokens that name a service and scopes. A downstream service that wants to honor those tokens verifies them with `POST /verify-token` or the signing secret. The vault never calls the linked service, and no route ever returns the stored credentials.

## Install and run

Requires Node `^22.20.0 || >=24.5.0` and npm.

```bash
git clone https://github.com/nirholas/x402-account-link
cd x402-account-link
npm install
cp .env.example .env    # read "Payment rails" and "Security defaults" below first
npm run dev             # vault on http://localhost:4036
```

An unpaid call to a paid route returns the 402 challenge, and free routes work without a wallet:

```bash
curl -s http://localhost:4036/health
curl -si -X POST http://localhost:4036/links -H 'content-type: application/json' \
  -d '{"owner":"0x0000000000000000000000000000000000000001","service":"acme-crm","scopes":["crm:read"],"credentials":{"apiKey":"k"}}'
```

The second call answers `402 Payment Required` with `{"x402Version":2,"error":...,"accepts":[...]}`: one entry per rail, with `amount` (`"10000"` is $0.01 in USDC atomic units, 6 decimals), `asset` and `payTo`. The same object is sent base64-encoded in the `PAYMENT-REQUIRED` header. To run the agent flow with a funded Base Sepolia wallet (testnet USDC from [faucet.circle.com](https://faucet.circle.com)), run this while the server is up:

```bash
PRIVATE_KEY=0xAgentWallet npm run client
```

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /links` | $0.01 | Signed link record and HMAC proof (`linkId`, `owner`, `service`, `scopes`, expiry, `credentialFingerprint`). Credentials are never returned by any route. |
| `GET /links/:id/token` | $0.002 | Scoped, expiring access token (default 15 minutes, at most 24 hours) |
| `GET /links/:id` | free | Link metadata, no secrets |
| `GET /links/:id/challenge` | free | The EIP-191 message the owner wallet signs to authorize a mint |
| `POST /verify-token` | free | Token introspection for downstream services |
| `POST /links/:id/revoke` | free | Revoke a link (owner signature required when `ALLOW_UNSIGNED_OWNER=false`) |
| `GET /health`, `GET /skill.md`, `GET /.well-known/x402` | free | Liveness, agent skill sheet, payment manifest |

A link expires after 30 days by default (`ttlSeconds`, from 60 seconds to 365 days). Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

## Payment rails

Every paid route answers an unpaid request with a `402` whose `accepts[]` has one entry per configured rail: USDC on Base (EIP-3009) or USDC on Solana (SPL `transferChecked`). The client retries with the payment in the `PAYMENT-SIGNATURE` header (x402 v2; a v1 `X-PAYMENT` header gets a 402 asking for the upgrade). The facilitator verifies the payment, the route runs, and the payment is settled only if the route answered below 400. The receipt (the facilitator's `SettleResponse`: `success`, `transaction`, `network`, `payer`) comes back in `PAYMENT-RESPONSE`.

**Order of operations: a rejected request is not charged.** `src/payments.ts` verifies the payment in the middleware, runs the route handler, and settles only on a 2xx/3xx answer. A paid call that the handler rejects (invalid `owner`, `service`, `scopes` or `credentials` on `POST /links`, or an unknown, revoked or expired link, a scope the link does not grant, or a failed owner signature on `GET /links/:id/token`) gets its 4xx without a `PAYMENT-RESPONSE`, and the signed payment is never submitted. If settlement fails after the handler ran, the buyer gets a 402 instead of the link record or token.

What the defaults do:

- **Base** defaults to Base Sepolia (`eip155:84532`, testnet). `NETWORK=base` switches to Base mainnet (`eip155:8453`).
- **Solana** follows the Base side unless `SOLANA_NETWORK` is set: Solana Devnet (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`) next to Base Sepolia, Solana mainnet (`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`) next to Base mainnet. Both rails default to testnets.
- **One facilitator settles both rails.** Unset, `FACILITATOR_URL` is `https://x402.org/facilitator` on testnets (Base Sepolia and Solana Devnet only) and `https://facilitator.payai.network` on mainnet (free, no key). At startup the server reads the facilitator's `/supported` list and leaves out any rail it cannot settle. The Solana fee payer (`extra.feePayer`) also comes from that list, so a Solana buyer needs USDC but no SOL.
- The receive addresses default to public ones of the suite, not yours. Set both addresses before you expose the server. The startup banner notes while the defaults are active.
- A rail whose `payTo` is not a valid address is omitted from `accepts` and the other rail keeps running.

## Security defaults

Out of the box this is a demo posture. Change all of these before you store anything real:

| Variable | Default | Effect of leaving it |
|---|---|---|
| `SIGNING_SECRET` | `x402-account-link-dev-secret` (in `src/sign.ts`) | Anyone can forge link proofs and scoped tokens, because the key is public in this repository |
| `VAULT_KEY` | falls back to `SIGNING_SECRET`, then to `x402-account-link-dev-vault-key` | The AES-256-GCM key is derived from a public string, so a copy of `data/links.json` can be decrypted by anyone |
| `ALLOW_UNSIGNED_OWNER` | `true` | Minting a token and revoking a link need no owner signature, so anyone who knows a `linkId` can revoke it, and mint tokens by paying. Set `false` to require an EIP-191 signature from the `owner` wallet |

`owner` is just a wallet address given at link creation. It is not proven then (no signature is required on `POST /links`). Later mints and revocations are checked against it when signatures are required: the owner signs the message from `GET /links/:id/challenge` (timestamp within 5 minutes) and sends it as `X-Owner-Signature` and `X-Owner-Timestamp`. `.env.example` sets `SIGNING_SECRET=` and `VAULT_KEY=` empty, and empty means the public defaults.

Links persist to `data/links.json` (file store, no database).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PAY_TO_ADDRESS` | suite public Base address | USDC receive address on Base |
| `SOLANA_PAY_TO_ADDRESS` | suite public Solana address | USDC receive address on Solana |
| `NETWORK` | `base-sepolia` | `base-sepolia` or `base`, or a CAIP-2 id (`eip155:84532`, `eip155:8453`) |
| `SOLANA_NETWORK` | follows `NETWORK` (Devnet with Base Sepolia, mainnet with Base) | `devnet` or `mainnet-beta`, or a CAIP-2 id |
| `FACILITATOR_URL` | `https://x402.org/facilitator` on testnets, `https://facilitator.payai.network` on mainnet | Facilitator that verifies and settles both rails |
| `SIGNING_SECRET`, `VAULT_KEY`, `ALLOW_UNSIGNED_OWNER` | see above | Security settings |
| `PORT` | `4036` | Listen port |

`SOLANA_RPC_URL` appears in `.env.example` but nothing in `src/` reads it.

## For AI agents

- [skill.md](skill.md): agent-facing capability sheet, also served at `GET /skill.md`.
- [/.well-known/x402](public/.well-known/x402): payment manifest served by the app, for indexers such as [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market).
- [examples/mcp-tool.md](examples/mcp-tool.md): wrap the vault as Claude tools (`create_account_link`, `mint_scoped_token`). This repo is not itself an MCP server.
- [docs/agents.md](docs/agents.md): agent guide. Coding agents: see [AGENTS.md](AGENTS.md).

## FAQ

### What is x402-account-link?

A small Express and TypeScript vault. It encrypts credentials you give it (AES-256-GCM, scrypt-derived key), keeps a signed record of the link, and issues scoped, expiring HMAC tokens for a fee per call over x402. It is a demo-grade building block, not an audited secrets manager.

### How much does it cost?

$0.01 to create a link and $0.002 per token mint, both in USDC. Metadata, challenge, token verification and revocation are free (the prices are the `PRICES` table in `src/server.ts`).

### Which chains and wallets work?

USDC on Base (Base Sepolia by default, Base mainnet with `NETWORK=base`) and on Solana (Devnet by default, mainnet when `NETWORK=base` or `SOLANA_NETWORK=mainnet-beta`). Agents use any x402 v2 client, for example `@x402/fetch` with a `viem` wallet on Base or a Solana signer. See "Payment rails".

### Am I charged if my request is rejected?

No. The payment is verified first and settled only after the route answers below 400, so a 400, 401, 403, 404 or 410 from `POST /links` or `GET /links/:id/token` costs nothing. See "Payment rails".

### Can an agent read the stored credentials back?

No route returns the credentials or the encrypted blob. `POST /links` returns a SHA-256 fingerprint of the canonical credential JSON, which proves what was stored without disclosing it. The code has no step that sends the credentials to the linked service, so a service that wants to honor a token verifies it with `POST /verify-token`.

### How do I require the owner's signature?

Set `ALLOW_UNSIGNED_OWNER=false`. Mints and revocations then need `X-Owner-Signature` and `X-Owner-Timestamp` headers: an EIP-191 signature, by the `owner` address given at creation, over the message from `GET /links/:id/challenge`. The signature check uses `viem`.

### How do I revoke a link?

`POST /links/:id/revoke`. It is free. A revoked link cannot mint tokens (`410 LINK_REVOKED`) and `POST /verify-token` reports its existing tokens as invalid with reason `link revoked`.

### Is it published to npm?

No. Run it from a clone. A Claude Code plugin with an operating skill is in `plugins/x402-account-link`.

## Docs

Site: <https://nirholas.github.io/x402-account-link/>. [Tutorial](docs/tutorial.md), [API](docs/api.md), [For agents](docs/agents.md), [curl walkthrough](examples/curl.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, bugs, integration help: **nichxbt@gmail.com** or open an [issue](https://github.com/nirholas/x402-account-link/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-account-link&type=Date)](https://www.star-history.com/#nirholas/x402-account-link&Date)

<!-- three.ws:growth -->
## Support the project

If x402-account-link saves you time, **[star it on GitHub](https://github.com/nirholas/x402-account-link)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-account-link%3A%20One-time%20account%20linking%20vault%20for%20agent%20flows%3A%20encrypted%20credential%20links%20with%20scoped%2C%20expiring&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-account-link) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-account-link%3A%20One-time%20account%20linking%20vault%20for%20agent%20flows%3A%20encrypted%20credential%20links%20with%20scoped%2C%20expiring%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-account-link) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-account-link) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-account-link&t=x402-account-link%3A%20One-time%20account%20linking%20vault%20for%20agent%20flows%3A%20encrypted%20credential%20links%20with%20scoped%2C%20expiring) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-account-link&title=x402-account-link%3A%20One-time%20account%20linking%20vault%20for%20agent%20flows%3A%20encrypted%20credential%20links%20with%20scoped%2C%20expiring)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-account-link` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-account-link/issues) or [start a discussion](https://github.com/nirholas/x402-account-link/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-account-link)](https://github.com/nirholas/x402-account-link/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
