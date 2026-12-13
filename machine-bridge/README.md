# Machine bridge setup

The bridge reads ASCII serial/TCP output and CSV/TXT exports. Machine presets are
unverified examples: confirm the actual output, port settings and units before use.
Modbus TCP/RTU, USB-TMC, GPIB and proprietary SDKs require separate adapters.

## Run and verify

Use Node.js 22 for development. From this folder:

```powershell
npm ci
npm run dev
npm test
npm run dist
```

Run Advent and its backend normally. The default browser connection is
`ws://localhost:9876`, on the same PC as the bridge. To use another endpoint, set
`VITE_MACHINE_BRIDGE_URL` when building the frontend. A packaged bridge does not
require Node.js to be separately installed on the bench PC.

Install the machine/adapter vendor's drivers. Select its actual COM port and exact
baud rate, parity, data/stop bits and terminator. Literal `\r`, `\n`, and `\t` are
accepted in the delimiter setting. The bridge listens; it does not send instrument
query commands. Machines requiring queries need their documented adapter.

The capture wizard now reads real hardware; deactivate any profile holding the same
COM port before capture. Paste Mode accepts an actual exported sample. Verify uses
the same extraction code as the active readers. Configure an end-of-test marker for
multiline serial/TXT reports so partial results are collected into one reading.

## Profiles and target fields

Use the mapper to select fields and explicit multipliers/offsets. CSV headers are
ignored as measurements; quoted fields and batches are supported. Export numeric
values with a dot decimal separator. Existing files form the starting position:
activate the profile before exporting a new file or appending readings. Files must
finish writing; CSV syntax errors remain visible until the export is corrected.

Supply `transformerId`, `coreId`, `coreType`, `ratio`, `percentage` and `burden` from
the machine output when available. Identified readings never fall back to another
core. Multiple ratios/measurement points require a matching ratio/percentage or an
explicit zero-based `metadata.ratioIdx`/`metadata.rowIndex`; unknown targets are ignored.
For legacy output without identities, keep only the intended test form open.

- Core: `singleValue` is current in mA; `value1000`, `value3000`, etc. identify flux
  points. A partial row remains selected until every configured point is filled.
- CT metering: `r100`, `p100`, `r25`, `p25` use burden percentages. The measurement
  current percentage is separate, e.g. `metadata.percentage: 5`.
  Wide reports can use `ratioError5pct`/`phaseError5pct`, etc.
- CT protection: `resistance` (Ohm), `excitationCurrent` (A), `alf`, etc.
  The legacy `excitingCurrent` field is mA and is converted to A for this form.
- CT PS: `vk`/`vkVal` (V), `iexVk`/`iex11Vk` (mA), `resistance` (Ohm).
- CT final electrical: explicit polarity/HV/OVIT outcomes plus named insulation
  measurements in MOhm. Outcomes normalize to Pass/Fail; tests are not inferred.
- PT: `PT_PRETEST` and `PT_TESTING` are separate stages. Set `coreId` to the report's
  core key, e.g. `metering` or `protection1`; final accuracy also needs its voltage
  percentage (80, 100 or 120). PT electrical IR fields use GOhm.

Example HTTP input (POST to `/api/reading`), or a WebSocket message with
`"type":"MACHINE_READING"`:

```json
{
  "readingId": "instrument-test-123",
  "targetForm": "PT_PRETEST",
  "mappedFields": { "r100": 0.12, "p100": 2, "r25": 0.1, "p25": 1.8 },
  "metadata": { "transformerId": "UNIT-ID", "coreId": "metering" }
}
```

Reuse a reading ID only when retrying the same result. Deduplication is bounded and
file offsets are session-local; this is not a durable acquisition queue. Pending
readings can be sent from Live Monitor. A sent reading is not a saved report:
review results and use the form's existing Save/approval actions. Verify results
against the physical machine, including failed tests, before commissioning.

## Optional network access

The server binds to loopback by default. LAN access requires both
`ADVENT_BRIDGE_HOST=0.0.0.0` and a secret `ADVENT_BRIDGE_TOKEN`. Requests then need
`Authorization: Bearer <token>` or a `?token=<token>` URL parameter. The phone page
can be opened with that parameter and retains it when transmitting.

For a hosted Advent frontend, set `ADVENT_BRIDGE_ORIGINS` to its exact origin
(comma-separated for several). Configure the browser endpoint and verify browser
local-network/HTTPS permissions in the deployed environment. TLS termination is
not supplied by the bridge. Do not expose this service directly to the internet.
