# token-radar-02

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/fudavid983-collab/token-radar-02/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/fudavid983-collab/token-radar-02/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar that ranks up to 200 pre-token protocols from a local snapshot. The offline dashboard shows implied valuations, peer sample counts, and a general trial checklist for each listed protocol.

## Board selection

The board admits eligible watchlist entries in snapshot watchlist order, up to 200. Eligible entries have an explicitly unissued token, no market cap, positive finite TVL, and are neither centralized exchanges nor version-suffixed listings. The watchlist can include entries at or above the TVL floor. Every other eligible protocol below the floor is scored before filling the remaining slots. The final board ranks by implied value, breaking ties by higher TVL and then slug. Unavailable estimates sort last. A short board writes the eligible rows and marks the shortfall in the dashboard and CLI.

## Run it

Tested with Node.js 22.18.0. Run from the repository root with the snapshot from the official kit. Adjust the example path to match where you unpacked the kit.

```powershell
node .\main.ts --input ..\token-radar-01-kit\input\snapshot.json --output .\out\local
```

```bash
MAKEFUN_OUTPUT_DIR=./out/local node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

`--input` accepts a JSON file of any extension or a directory containing `snapshot.json`. For each of `--input` and `--output`, the first separated option takes precedence, followed by the first equals-form option, then `MAKEFUN_INPUT_DIR` or `MAKEFUN_OUTPUT_DIR`, then `/input` or `/output` respectively. An empty selected path or missing option value is an error.

Open `out/local/dashboard/index.html` directly in a browser. Keep the generated dashboard directory together so its relative CSS and scripts, including `runtime/data.js`, resolve offline. The root-level `data.js` contains the full radar for existing consumers. The dashboard uses a smaller data script, and `dossier.json` packages the dashboard under the configured size limits.

## Trial checklist

Each row provides category-based checks marked `general_guidance`. The local snapshot includes valuation inputs. A verified route requires protocol-specific evidence for the product URL, network, supported assets, minimums, eligibility, fees, and exit terms. Record the official sources and verification date alongside any route before labeling it verified.

## Screenshots

The dossier includes three reference screenshots captured from this dashboard using the official kit snapshot. Its dashboard source contains `capture-provenance.json` with the current snapshot's date, source, and SHA-256, the screenshot hashes, and a null field for the screenshots' own snapshot hash. The bundled RGB PNGs are validated with Node.js. Replacement JPEGs and other PNG encodings use a local Python installation with Pillow. Set `TOKEN_RADAR_PYTHON` if its executable is named differently.

---
Entered on [make.fun](https://make.fun/?ref=6rsf6hyy&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
