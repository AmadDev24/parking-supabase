> **This fork:** the ESP32 now posts to the Vercel function `/api/ingest` with an
> `X-Device-Key` header, and `server/bridge.mjs` is gone. Sections 3, 4, 8 and 9
> below describe the old local bridge; use **SETUP.md step 7** for the firmware
> change and for testing. Wiring, pin map and counting logic are unchanged.

# Hardware Setup — ESP32 Gate Controller to Dashboard

How the 8 IR sensors, 2 ultrasonic sensors, 2 servos and OLED talk to the web app.

```
  ESP32 (WiFi)                    your PC                        browser
  ─────────────                   ───────                        ───────
  8x IR  ┐
  2x US  ├─► Hostel_Parking_esp.ino
  2x servo ┤      │
  OLED   ┘        │ POST /api/ingest (JSON, every 2 s)
                  ▼
            server/bridge.mjs  :8090
                  │ GET /api/state
                  ▼
            vite dev server :5173  (proxy /api)
                  │
                  ▼
              http://localhost:5173   ← dashboard
```

The board is the counter. The dashboard displays what the board reports and
stops offering manual count correction while a board is connected.

---

## 1. Files

| File | What it is |
|---|---|
| `~/Arduino/Hostel_Parking_esp/Hostel_Parking_esp.ino` | ESP32 firmware (copy of the sketchbook one) |
| `C:\Users\User\OneDrive\Documents\Arduino\Hostel_Parking_esp\` | where the Arduino IDE actually looks |
| `server/bridge.mjs` | HTTP bridge: receives the board, serves `/api/state` |
| `server/simulate_board.mjs` | fake ESP32, same protocol — test with no hardware |
| `src/api/livegate.ts` | browser client that reads the bridge |
| `vite.config.ts` | proxies `/api` → `:8090` |

---

## 2. Pin map (as wired)

### IR sensors — 8

One sensor counts cars **in** to a zone, one counts **out**. Module output goes
LOW when the beam is broken.

| Zone | IR in | IR out |
|---|---|---|
| A | 34 | 35 |
| B | 36 | 39 |
| C | 32 | 33 |
| D | 25 | 26 |

⚠ GPIO 34–39 are **input-only with no internal pull-ups**. That is fine for IR
modules, which actively drive the line. Do **not** enable `INPUT_PULLUP` on them —
it silently does nothing. If your module is open-collector and the line floats,
add a 10 kΩ resistor to 3V3.

### Ultrasonic — 2 (HC-SR04)

| Gate | TRIG | ECHO |
|---|---|---|
| Entry | 27 | 14 |
| Exit | 4 | 5 |

⚠ **ECHO is 5 V and the ESP32 is 3.3 V.** Use a divider — 1 kΩ from ECHO to the
pin, 2 kΩ from the pin to GND — or power the sensor from 3V3 (shorter range, no
divider needed). Feeding 5 V into ECHO is the most common way to kill an ESP32.

### Servos — 2

| Gate | Signal |
|---|---|
| Entry arm | 18 |
| Exit arm | 19 |

⚠ Power the servos from a **separate 5 V supply**, not the ESP32's 3V3 pin. A
stalled servo browns the board out and reboots it mid-count. **Common GND is
still required** between the servo supply and the ESP32.

### OLED — SSD1306 128×64 I2C

| Signal | Pin |
|---|---|
| SDA | 16 |
| SCL | 17 |

Not the ESP32 default (21/22) because GPIO 22 is free but 21/22 are commonly
already used; 16/17 avoids the servo pins entirely.

---

## 3. Configure before flashing

Open the sketch and set three constants at the top:

```cpp
const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASS = "YOUR_WIFI_PASSWORD";
const char* BRIDGE_HOST = "192.168.1.100";   // your PC's IP
```

**Finding `BRIDGE_HOST`:** on Windows run `ipconfig` and read the **IPv4 Address**
of the WiFi adapter. Do **not** use `localhost` or `127.0.0.1` — from the ESP32
that means *the ESP32 itself*, and the POST will fail with no useful error.

Both devices must be on the same network. Phone-hotspot works fine.

---

## 4. Run it

Three terminals, in this order:

```bash
# 1. the bridge (this is what the ESP32 posts to)
cd hostel-parking
node server/bridge.mjs

# 2. the dashboard
npm run dev

# 3. open
#    http://localhost:5173
```

Then flash the sketch from the Arduino IDE (board: **ESP32 Dev Module**).

### Without hardware

```bash
node server/bridge.mjs
node server/simulate_board.mjs --traffic     # fake ESP32
npm run dev
```

The dashboard treats the simulator exactly like the real board — that is the
point: if it works with `simulate_board.mjs`, only the sender differs when you
plug in the ESP32.

---

## 5. How to tell it is actually connected

Top-right of the header, next to the clock:

| Badge | Meaning |
|---|---|
| **ESP32** (green, pulsing) | board reported within the last 20 s — this is real sensor data |
| **DEMO** (grey) | no board reporting; the built-in simulator is driving the screens |

The badge is not cosmetic. Without it you cannot tell a live lot from a simulated
one, and "68 occupied" is meaningless if nobody knows who counted.

When the board is live:

- **Live lot** gains a **"Bays free by zone"** card with a bar per zone.
- The 1× / 60× / 600× speed control is disabled — there is nothing to simulate.
- **"Enter counted total…"** is replaced by a note, because the board overwrites
  the number every 2 s. A correction there would be a lie in the audit log.

If you unplug the ESP32, the badge flips to DEMO within ~20 s and the simulator
takes over again. It never silently freezes on the last value.

---

## 6. Serial output while flashing

Open Serial Monitor at **115200 baud**. You should see:

```
[boot] Hostel Parking gate controller
[wifi] joining YOUR_WIFI
[wifi] connected, IP 192.168.1.42
[boot] 4 zones x 30 bays = 120 bays
[boot] free HTTP on http://192.168.1.42/
[http] diagnostic server on port 80
```

Then, as cars move:

```
[zone A] IN  -> 13/30
[gate] opening (car at 22 cm)
[gate] closing (74 cm)
```

The board also serves its own JSON at `http://<board-ip>/` — open it in a browser
on your phone to prove the board is alive **without** the PC involved. If that
works but the dashboard does not, the problem is the bridge IP, not the ESP32.

---

## 7. Counting logic (why it does not drift)

An IR beam gives a **level**, not an event. A car sitting in the beam would be
counted hundreds of times per second, so each sensor is **edge-triggered with a
lockout**:

- On the first read after boot, the level is recorded but **not counted** — a car
  already parked in the beam is not an arrival.
- A `HIGH → LOW` transition is a candidate event.
- After a trigger, that sensor is deaf for `LOCKOUT_MS` (900 ms), the time one car
  needs to clear the beam.

Zone occupancy is clamped to 0…30. The OLED and the dashboard both read the same
clamp, so a zone cannot report −1 free.

**Servos are driven by the ultrasonic, not the IR.** The IR tells you a car
passed; the ultrasonic tells you a car is physically sitting at the arm. Opening
on an IR pulse would drop the barrier before the car arrived.

---

## 8. Protocol

The ESP32 POSTs to `http://<pc-ip>:8090/api/ingest` every 2 s — a heartbeat even
with no traffic, so the dashboard can tell "quiet" from "dead".

```json
{
  "lot": "blok-a",
  "capacity": 120,
  "uptime_ms": 9320,
  "zones": [
    { "id": "A", "occupied": 17, "capacity": 30 },
    { "id": "B", "occupied": 18, "capacity": 30 },
    { "id": "C", "occupied": 21, "capacity": 30 },
    { "id": "D", "occupied": 12, "capacity": 30 }
  ],
  "events": [
    { "ms": 8100, "zone": "A", "dir": "i" }
  ]
}
```

The board sends `millis()`, which restarts at 0 on reboot. The bridge converts
that to wall-clock time and detects the reboot as the clock jumping backwards —
without it, every event after a power cut would look like it happened in 1970.

Events are cleared from the board's queue **only after a 2xx response**, so a
dropped POST re-sends rather than losing a car.

The bridge rejects bad data before it reaches the UI: negative occupancy,
occupancy above a zone's capacity, non-numeric counts, malformed JSON.

### Endpoints

| Method | Path | Who calls it |
|---|---|---|
| `POST` | `/api/ingest` | ESP32 |
| `GET` | `/api/state` | dashboard (via Vite proxy) |
| `GET` | `/health` | you, when debugging |
| `GET` | `/` | plain-text summary + per-zone free counts |

---

## 9. Troubleshooting

**Badge stays DEMO with the ESP32 powered**
1. Is the bridge running? `curl http://localhost:8090/health` → `online:false` means
   no board has ever reached it.
2. Is `BRIDGE_HOST` your PC's LAN IP, not `localhost`?
3. Can the ESP32 reach the PC? Open a browser on the phone on the same WiFi and
   hit `http://<pc-ip>:8090/health`. If that fails, **Windows Firewall** is
   blocking Node — allow it on Private networks.
4. Is the PC on the same subnet as the ESP32?

**Badge says ESP32 but the count is wrong**
The IR sensors are miscounting, not the software. Typical causes: beam left
broken by debris (every reboot skips it, which hides it), `LOCKOUT_MS` too short
for slow pedestrians, or a zone sensor wired to the wrong pin. Check the serial
log — it prints each `[zone X] IN/OUT` as it happens.

**OLED blank**
Run an I2C scan; the module is usually `0x3C` but some are `0x3D`. If it is
`0x3D`, change the address in `display.begin()`.

**Servo jitters or the board reboots when the arm moves**
Power. The servo is drawing from the ESP32's 3V3 pin. Separate 5 V supply, common
GND.

**Port 5173 already in use**
Vite silently moves to 5174 — check the `Local:` line. Free it with
`netstat -ano | findstr :5173` then `taskkill /PID <pid> /F`.

---

## 10. What this does not do yet

Being explicit, so you do not go looking:

- **No authentication on the bridge.** Anyone on your WiFi can POST to it. Fine
  for a campus demo, not for a real deployment.
- **No persistence.** Restarting the bridge clears occupancy back to whatever the
  board next reports, and the event log starts again.
- **The board keeps counting with WiFi down**, but the dashboard will show DEMO
  until it reconnects — the count is not replayed from the board afterwards.
- **Occupancy is a running counter, not a sensor reading.** If a car parks across
  a beam for hours, the count drifts. That is why the site still has manual
  correction — but it is disabled while the board is connected, so during a live
  run the fix is to power-cycle with the lot empty.
- **No per-bay or per-slot data.** Four zones, two counters each. It can tell you
  Zone C has 9 free; it cannot tell you which 9.
