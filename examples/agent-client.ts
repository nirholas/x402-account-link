/**
 * Full x402 v2 payment flow against x402-account-link using @x402/fetch.
 *
 *   PRIVATE_KEY=0x... BASE_URL=http://localhost:4036 npx tsx examples/agent-client.ts
 *
 * The wallet needs testnet USDC on Base Sepolia — faucet: https://faucet.circle.com
 *
 * This service is DUAL-RAIL: every 402 offers USDC on Base *and* USDC on Solana.
 * This example registers only the EVM scheme, so the client takes the EVM rail
 * (see the Solana note at the bottom of the file).
 */
import { decodePaymentResponseHeader } from "@x402/core/http";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";

const BASE_URL = process.env.BASE_URL || "http://localhost:4036";
const pk = process.env.PRIVATE_KEY;
if (!pk) {
  console.error("Set PRIVATE_KEY to a funded Base Sepolia wallet (testnet USDC: https://faucet.circle.com)");
  process.exit(1);
}

const account = privateKeyToAccount(pk as `0x${string}`);

// The 402 lists both rails. A viem wallet can only sign the EVM one; with only
// the EVM scheme registered, the client picks the EVM entry by itself.
const client = new x402Client().register("eip155:*", new ExactEvmScheme(account));
const payFetch = wrapFetchWithPayment(fetch, client);

function receipt(res: Response): string {
  const h = res.headers.get("PAYMENT-RESPONSE");
  if (!h) return "(no PAYMENT-RESPONSE header)";
  try {
    return JSON.stringify(decodePaymentResponseHeader(h));
  } catch {
    return h;
  }
}

async function main() {
  console.log(`agent wallet: ${account.address}\n`);

  // 1. Paid: create an encrypted link ($0.01)
  console.log("POST /links  ($0.01) …");
  const createRes = await payFetch(`${BASE_URL}/links`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      owner: account.address,
      service: "example-airline",
      label: "Frequent flyer account",
      scopes: ["booking:read", "booking:write"],
      credentials: { username: "traveler1", password: "correct-horse-battery" },
    }),
  });
  const created = await createRes.json();
  console.log(JSON.stringify(created, null, 2));
  console.log("payment receipt:", receipt(createRes), "\n");

  const linkId = created.link.linkId;

  // 2. Paid: mint a scoped token ($0.002). In production, first sign the
  //    challenge from GET /links/:id/challenge and pass X-Owner-Signature.
  console.log(`GET /links/${linkId}/token?scope=booking:read  ($0.002) …`);
  const tokenRes = await payFetch(`${BASE_URL}/links/${linkId}/token?scope=booking:read&ttlSeconds=600`);
  const token = await tokenRes.json();
  console.log(JSON.stringify(token, null, 2));
  console.log("payment receipt:", receipt(tokenRes), "\n");

  // 3. Free: any downstream service can verify the token.
  const verifyRes = await fetch(`${BASE_URL}/verify-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: token.token }),
  });
  console.log("POST /verify-token →", JSON.stringify(await verifyRes.json(), null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/* ─────────────────────────────────────────────────────────────────────────────
 * Paying on the SOLANA rail instead
 *
 * The same 402 also offers a Solana entry, for example on devnet:
 *
 *   { "scheme": "exact", "network": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
 *     "amount": "10000", "asset": "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
 *     "payTo": "<base58>", "extra": { "feePayer": "<the facilitator's fee payer>" } }
 *
 * Register the official SVM scheme next to (or instead of) the EVM one; the
 * client picks whichever rail it has a signer for. The facilitator's fee payer
 * covers the SOL network fee, so the agent needs USDC only. In a browser,
 * @three-ws/x402-payment-modal drives Phantom end to end.
 *
 *   import { ExactSvmScheme } from "@x402/svm/exact/client";
 *   import { createKeyPairSignerFromBytes } from "@solana/kit";
 *   import { base58 } from "@scure/base";
 *
 *   const signer = await createKeyPairSignerFromBytes(base58.decode(process.env.SOLANA_PRIVATE_KEY!));
 *   const client = new x402Client().register("solana:*", new ExactSvmScheme(signer));
 *   const payFetch = wrapFetchWithPayment(fetch, client);
 *
 * Raw dual-rail 402, for reference (the body repeats the base64 PAYMENT-REQUIRED header):
 *
 *   curl -s -X POST http://localhost:4036/links -H 'content-type: application/json' \
 *     -d '{"owner":"0x1111111111111111111111111111111111111111","service":"demo","credentials":{"k":"v"}}' | jq .accepts
 * ───────────────────────────────────────────────────────────────────────────── */
