# Pole API, for Daniel

Each cage has its own key: Office > כלובים וערים > עריכה > חיבור עמוד. Send it as header `X-Pole-Key`.

**1. What should the lamp show?** Poll about twice a second. This is also the heartbeat: after 15 s of silence the cage works without a pole.

    GET /api/pole
    {"cage":4,"mode":"lit","color":"#1238E0"}

| mode | meaning |
|---|---|
| off | dark |
| lit | a box is on its way to this cage |
| red | a wrong box is in this cage. Stays red until it is taken out |
| pull | a driver is emptying the cage. Also returns `expected` and `counted` |

**2. A box moved**

    POST /api/pole      Content-Type: application/json
    {"type":"in","id":"a7f3-000123","barcode":"177267"}

- `type`: `in` or `out`. Direction matters, so one distance sensor is not enough.
- `id`: unique per movement. If there is no answer, resend with the same `id`; it counts once.
- `barcode`: optional, when the camera read it. It lets the server know exactly which box moved.

Answers: `placed`, `wrong`, `cleared`, `counted`, `returned`, `unknown`, `unexpected`, `ignored`.

Without `barcode`, "in" is matched to the oldest box waiting for that cage. If none is waiting, it is treated as the most recently scanned box put in the wrong place. So two boxes swapped between two lit cages are only caught with `barcode`.

**The first puck still works** with firmware v5: put the cage's key in the `APP_KEY` line and the new address in `BACKEND`. It reports "in" only.
