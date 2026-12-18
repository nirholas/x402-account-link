# For AI agents

## Discovery

Two files tell an agent everything it needs:

- [`skill.md`](https://github.com/nirholas/x402-account-link/blob/main/skill.md) — human/agent-readable
  capability sheet: endpoints, prices, schemas, payment details. Served live at `GET /skill.md`.
- `GET /.well-known/x402` — machine-readable manifest (`x402Version`, `resources[]` with
  price, network, asset and the live `accepts` per route, plus the active rails and
  facilitator). This is the format indexed by
  [x402scan.com](https://x402scan.com), the x402 Bazaar, and [agentic.market](https://agentic.market).

## Paying — two rails, one 402

**Pay in USDC on Base or Solana — your client picks the rail.** Every paid route answers an
unpaid request with a single `402` whose `accepts` array carries both:

| rail | network (CAIP-2) | asset | payTo | signs |
|---|---|---|---|---|
| EVM | Base Sepolia `eip155:84532` (default) / Base `eip155:8453` | USDC (`0x036C…CF7e` on Sepolia) | `0x40252CFDF8B20Ed757D61ff157719F33Ec332402` | EIP-3009 `transferWithAuthorization` |
| Solana | Solana Devnet `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` (default) / Solana `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` | USDC (`4zMM…ncDU` on Devnet) | `WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW` | SPL `transferChecked` |

Both rails default to testnets: Solana follows the Base side unless `SOLANA_NETWORK` is set.
Verification and settlement go to one facilitator for both rails (`FACILITATOR_URL`; unset,
`https://x402.org/facilitator` on testnets and `https://facilitator.payai.network` on mainnet).
The server never holds a key. The Solana entry's `extra.feePayer` is the facilitator's fee
payer, read from its `/supported` list, so a paying agent needs only USDC.

Any x402 v2 client works. With `@x402/fetch` on the EVM rail:

```ts
import { privateKeyToAccount } from "viem/accounts";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { decodePaymentResponseHeader } from "@x402/core/http";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";

// Only the EVM scheme is registered, so the client pays the EVM entry.
const client = new x402Client().register("eip155:*", new ExactEvmScheme(privateKeyToAccount(process.env.PRIVATE_KEY)));
const payFetch = wrapFetchWithPayment(fetch, client);
const res = await payFetch(`${BASE}/links/${id}/token?scope=booking:read`);
const { token, expiresAt } = await res.json();       // the artifact, in-response
const receipt = decodePaymentResponseHeader(res.headers.get("PAYMENT-RESPONSE")!); // settlement receipt
```

On the Solana rail, register `ExactSvmScheme` from `@x402/svm/exact/client` with a Solana
signer for `"solana:*"`; it builds and signs the SPL transfer to `payTo` with `extra.feePayer`
as fee payer and sends the same base64 `PAYMENT-SIGNATURE` envelope. In a browser,
`@three-ws/x402-payment-modal` does the whole Solana flow against this challenge with no wallet code.

The flow is identical on both rails: request → `402` + requirements (body and base64
`PAYMENT-REQUIRED` header) → client signs a USDC payment → retry with `PAYMENT-SIGNATURE` →
the server verifies, runs the route, and settles only if it answered below 400 → `200` with the
artifact in the body and the receipt (`{success, transaction, network, payer}`) in
`PAYMENT-RESPONSE`. A rejected request (4xx) is not charged.

## Protocol version

This service speaks **x402 v2**. The challenge is
`{ x402Version: 2, error, resource, accepts[], extensions }`, sent as the JSON body and
base64-encoded in the `PAYMENT-REQUIRED` header. Networks are CAIP-2 ids. Each route's
invocation contract is in `extensions.bazaar` — `input` (HTTP method, path/query params, JSON
body fields) and `output` (JSON Schema of the success body) — so a client can build a correct
call and validate the response straight from the 402 it just received, without fetching the
OpenAPI document first.

x402 v1 clients (an `X-PAYMENT` header) get a 402 that asks them to resend the payment in
`PAYMENT-SIGNATURE`.

## What you get back

- `POST /links` ($0.01) → **signed link record + proof**. Keep `linkId` (future mints),
  `credentialFingerprint` (proof of what was vaulted), and `proof.signature` (HMAC over the
  record — verifiable against the vault's `SIGNING_SECRET`).
- `GET /links/:id/token` ($0.002) → **the scoped token itself**, plus its expiry. Present it
  to whatever downstream service trusts this vault; they validate via free `POST /verify-token`.

Nothing is delivered "later" — every payment produces its artifact in the same response.

## MCP integration

See [`examples/mcp-tool.md`](https://github.com/nirholas/x402-account-link/blob/main/examples/mcp-tool.md)
for a minimal MCP server exposing `create_account_link` and `mint_scoped_token` to Claude,
including a `claude_desktop_config.json` snippet. For a full commerce toolbox, use
[x402-mcp-commerce](https://github.com/nirholas/x402-mcp-commerce).

## Listing this service

Operators: to make your deployment discoverable, keep `/.well-known/x402` reachable at your
public origin and submit the URL to x402scan.com, the x402 Bazaar, and agentic.market. The
manifest already carries prices, **both networks**, assets, payTo per rail, and output schemas
in their expected shape.

## Contact

**nichxbt@gmail.com**
