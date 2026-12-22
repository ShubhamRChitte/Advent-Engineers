
  # Admin Panel Design

  This is a code bundle for Admin Panel Design. The original project is available at https://www.figma.com/design/da6bPT1SMNFrFaRGWA35Nn/Admin-Panel-Design.

  ## Running the code

  Run `npm i` to install the dependencies.

  Run `npm run dev` to start the development server.

## Machine Link automation

Machine Link is disabled by default. Add this to your existing `frontend/.env`:

```dotenv
VITE_MACHINE_BRIDGE_ENABLED=false
```

With automation disabled, manual entry remains available and the app makes no Machine Link WebSocket connections or retries. The sidebar connection controls are hidden and testing forms show Manual entry. Normal application live updates keep their existing connection.

When ready to automate, set `VITE_MACHINE_BRIDGE_ENABLED=true`. The optional `VITE_MACHINE_BRIDGE_URL` defaults to `ws://localhost:9876`. Restart the frontend dev server after changing these values; rebuild and redeploy for a production build. See [.env.example](.env.example) for the Machine Link settings.
