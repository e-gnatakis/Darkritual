# DARK RITUAL UI preview

This is a local-only workbench prototype. The Ritual connection diagnostic is read-only and disabled by default.

## Run

```bash
npm run start:web
```

Open `http://127.0.0.1:4173`.

To explicitly enable the on-demand read-only Ritual Mainnet status probe:

```bash
DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true npm run start:web
```

The Integrations page does not contact Ritual when it loads. Only clicking **Check Ritual connection** requests the local `/api/ritual/status` endpoint. When enabled, the local server checks chain ID and latest block height through the official Ritual HTTPS RPC endpoint. The probe does not sign, submit transactions, inspect wallet balances, fund RitualWallet, launch agents or pay for inference.

## Important limitations

- All agents, tasks, counts and activity are illustrative sample data.
- There is no account system, authenticated API, database or live marketplace connection.
- The optional Ritual probe is a read-only connectivity diagnostic, not an agent-runtime integration or proof of RPC honesty.
- No wallet connection, DeFi quote, transaction simulation or broadcast occurs.
- No customer funds, private keys, passkeys, recovery phrases or confidential files are requested.
- The remaining preview controls navigate screens and inspect sample service definitions only. They do not create real tasks or execute transactions.
- The local server binds to loopback only and applies a restrictive Content Security Policy.

This is a design/interaction prototype, not a hosted beta. Do not expose it through a public reverse proxy.
