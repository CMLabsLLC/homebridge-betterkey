# Homebridge BetterKey

Bridge BetterKey's **Home Arrival** and **Home Departure** events into HomeKit through
Homebridge. Home Arrival publishes a privacy-preserving event when your car parks inside
the Home area you drew in the app. Home Departure publishes one when the car itself
leaves. Product overview lives at
[betterkey.xyz/home-arrival](https://betterkey.xyz/home-arrival).

> [!NOTE]
> Home Departure needs a BetterKey app version that includes it. If you do not see it
> under **Features → Smart Home**, the departure sensor stays inactive and Home Arrival
> works as usual.

Each BetterKey vehicle appears in HomeKit with two **motion sensors**, _{Vehicle} Parked
at Home_ and _{Vehicle} Departed from Home_. When BetterKey confirms an arrival or a
departure, the matching sensor flips to _motion detected_ for 30 seconds and then back to
_no motion_, so an Apple Home automation can run. Neither is a continuous presence
sensor, and the plugin never reports an ongoing away-from-home state.

> [!IMPORTANT]
> BetterKey compares the confirmed park to your Home area entirely on your iPhone.
> Your Home coordinate, the confirmed park coordinate, and the radius never leave the
> device. Only a short-lived arrival or departure event (id, vehicle, timestamp) is sent
> to the BetterKey service for this plugin to poll. Confirmed events are retained for
> 24 hours and then deleted.

## Requirements

- Homebridge 1.6 or newer
- Node.js 20 or newer
- An active BetterKey subscription
- A BetterKey API key
- iOS BetterKey with Home Arrival turned on and a Home area configured
  (Features → Smart Home → Home Arrival)
- For departures, Home Departure turned on and a Bluetooth beacon paired to each vehicle
  you want departure events for
- Active connected services on the vehicle through the manufacturer's own account
  and app (Subaru Starlink, HondaLink, Bluelink, FordPass, and so on). BetterKey
  reads arrival events through that layer, so it has to be active. Most brands
  include a multi-year trial with a new vehicle and move to a paid tier afterwards;
  check your OEM app if you are not sure whether yours is still current.

## Installation

Install from the Homebridge UI by searching for **BetterKey**, or from the command
line:

```bash
npm install -g homebridge-betterkey
```

## Turn on Home Arrival and create an API key

In the BetterKey app:

1. Open **Features → Smart Home → Home Arrival** and turn it on. Tap
   **Set your home area** to open the map, drop the pin on your parking spot, and
   confirm the radius (default 150 m).
2. Switch to the **Account** tab, open **Tools → API Access**, tap **Add API key**,
   and copy the full `bk_…` secret. It is shown only once.

Treat the API key like a password. Homebridge stores it in its local configuration.
If it is exposed, revoke it in BetterKey and generate a replacement.

### Home Departure (optional)

1. Pair a beacon to the vehicle in BetterKey. The beacon is how BetterKey knows the car
   left, and not just your phone.
2. Open **Features → Smart Home → Home Departure** and turn it on. It uses the same Home
   area and the same API key.

## Configuration

The Homebridge UI presents the supported settings. A manual platform entry looks like
this:

```json
{
  "platform": "BetterKey",
  "name": "BetterKey",
  "apiKey": "bk_REPLACE_WITH_YOUR_KEY",
  "pollIntervalSeconds": 60,
  "verboseLogging": false
}
```

| Setting               |  Default | Description                                                      |
| --------------------- | -------: | ---------------------------------------------------------------- |
| `apiKey`              | required | API key from BetterKey **Account → Tools → API Access**.         |
| `pollIntervalSeconds` |     `60` | How often to check for new events. Allowed range: 30–600 s.      |
| `verboseLogging`      |  `false` | Logs event ids and dispatch outcomes. API keys are never logged. |

The service endpoint is selected by BetterKey and is not configurable.

## What appears in HomeKit

Each BetterKey vehicle becomes one Homebridge accessory with two services:

- **{Vehicle} Parked at Home** — a motion sensor. When BetterKey confirms a new Home
  park for that vehicle, it flips to _motion detected_ for 30 seconds and then back
  to _no motion_.
- **{Vehicle} Departed from Home** — a motion sensor that does the same when BetterKey
  confirms the vehicle left Home. It appears for every vehicle, but stays inactive for
  vehicles without a paired beacon.

Use them as Apple Home automation triggers: for example, _When Forester Parked at
Home detects motion after sunset, turn on the driveway lights._

## What this plugin does not do

- It never reports an ongoing away-from-home or "not parked" state.
- It never receives your Home coordinate, the confirmed park coordinate, the radius,
  or the vehicle's location.
- It cannot lock, unlock, start, stop, or otherwise command a vehicle.
- It does not track vehicle presence beyond confirmed Home arrivals and departures.
- It does not receive push notifications; it polls the API on the configured interval.

## Missed opportunities are possible

BetterKey confirms parks by observing successful park detections on your iPhone. If
the OS suspends the app, denies location, or throttles background work, a specific
park at Home may be missed and the event may never fire. Design HomeKit automations
so a missed trigger is inconvenient rather than unsafe.

A departure can be missed for the same reasons, and also when BetterKey did not confirm
the earlier park at Home. The plugin ignores departures more than 15 minutes old, so a
Homebridge outage does not run a "leaving home" automation hours late.

If you notice a pattern of missed events, check that BetterKey has **Always** location
access on iOS and that background app refresh is enabled.

## Troubleshooting

### API key invalid or revoked

Generate a replacement under **Account → Tools → API Access** in BetterKey and update
the Homebridge configuration. Also confirm your BetterKey subscription is active.

### The motion sensor never triggers

Confirm all of the following:

1. Your BetterKey subscription is active and the API key has not been revoked.
2. Home Arrival is on in **Features → Smart Home → Home Arrival** and a
   Home area has been set on the map.
3. The vehicle is currently reporting successful park confirmations in the BetterKey
   app's Park Location screen.
4. When you last drove home, BetterKey's "parked" confirmation actually landed on
   your iPhone.
5. `pollIntervalSeconds` is at or near its default. A very long interval delays event
   pickup by up to that many seconds.

Confirmed arrivals persist server-side for 24 hours, so a Homebridge restart within
that window will still find any unprocessed ones.

If only the departure sensor never triggers, also confirm that Home Departure is on, that
the vehicle has a paired beacon, and that BetterKey confirmed the park at Home before you
left.

### A vehicle is missing

Restart Homebridge after confirming the vehicle appears in BetterKey. The dynamic
platform reconciles added and removed vehicles during startup.

For diagnostic timestamps, temporarily enable `verboseLogging`. Remove API keys and
other account details before attaching logs to a public issue.

## Architecture

See the [architecture overview](docs/architecture.md) for the system boundaries,
event lifecycle, authentication model, data handling, and known limitations.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before changing the event contract or filing
compatibility observations.

## Privacy and security

- The plugin sends the configured API key only to the BetterKey service.
- The BetterKey service exposes only the id, vehicle, and timestamps of a confirmed
  Home arrival or departure to an API-key holder. No coordinate is ever sent over this
  channel.
- Events expire and become unreadable 24 hours after they occur.
- Revoke an API key at any time from **Account → Tools → API Access** in BetterKey.

## License

[MIT](LICENSE) © CMLabs LLC
