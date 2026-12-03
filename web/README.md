# DARK RITUAL UI preview

This is a static, local-only design prototype for the future beta workbench.

## Run

```bash
npm run start:web
```

Open `http://127.0.0.1:4173`.

## Important limitations

- All agents, tasks, counts and activity are illustrative sample data.
- There is no account system, authenticated API, database or live marketplace connection.
- No Ritual RPC calls, wallet connection, DeFi quote, transaction simulation or broadcast occurs.
- No customer funds, private keys, passkeys, recovery phrases or confidential files are requested.
- The prototype's controls navigate screens and inspect sample service definitions only. They do not create real tasks or execute transactions.
- The local server binds to loopback only and applies a restrictive Content Security Policy.

This is a design/interaction prototype, not a production beta. Do not expose it through a public reverse proxy.
