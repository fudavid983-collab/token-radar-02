# token-radar-02

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/fudavid983-collab/token-radar-02/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/fudavid983-collab/token-radar-02/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar. It reads a sealed DefiLlama snapshot of 758 protocols and ranks 200 that have not issued a token by an implied value: each protocol's TVL multiplied by its category's median market-cap/TVL ratio of already-tokenized peers, adjusted for 7-day TVL growth and for how long the protocol has been tracked. Every row carries a concrete farm plan. The dashboard is a static page — sortable, filterable, with a detail view per protocol that shows the model's arithmetic.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

---
Entered on [make.fun](https://make.fun/?ref=6rsf6hyy&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards
