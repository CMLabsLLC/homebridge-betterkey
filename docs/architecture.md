# Homebridge plugin architecture

This document is the public-facing architecture overview of BetterKey's Homebridge integration. A Production
Deployment workflow in the private BetterKey repository syncs this file into
[`CMLabsLLC/homebridge-betterkey`](https://github.com/CMLabsLLC/homebridge-betterkey) at `docs/architecture.md`,
so the public plugin repository always carries the same architecture description that shipped with the live
service.

Internal companion documents remain in the private repository and are not copied here:

- The full system boundary description, the exhaustive API surface, deliberate exclusions, and operational notes.
- The npm release runbook for the plugin.
- The staging smoke-test runbook.

## System

```mermaid
flowchart LR
    owner[Vehicle owner]

    subgraph phone[iPhone]
        app[BetterKey app]
    end

    subgraph backend[BetterKey backend]
        api[Go API]
        store[(Firestore: events and API-key digests)]
    end

    subgraph installation[Homebridge or HOOBS]
        plugin[homebridge-betterkey]
        homekit[HomeKit motion sensors]
    end

    owner -->|Signs in and mints an API key| app
    owner -->|Pastes the API key into Homebridge| plugin
    app -->|Publishes confirmed arrival and departure events over Firebase JWT| api
    plugin -->|Polls events and reads vehicle names with the API key| api
    api --- store
    plugin -->|Pulses motion sensors on new events| homekit
```

## Event lifecycle

```mermaid
sequenceDiagram
    actor Owner
    participant App as iPhone app
    participant API as BetterKey API
    participant DB as Firestore
    participant Plugin as Homebridge plugin
    participant Home as HomeKit

    App->>App: Confirm park and compare to local Home geofence
    App->>API: Publish event over Firebase JWT
    API->>DB: Store id, type, vehicleId, occurredAt, expiresAt
    API-->>App: 201 with server-assigned expiresAt
    Plugin->>API: Poll events with API key (approx every 60 s)
    API-->>Plugin: Unseen unexpired events
    Plugin->>Home: Pulse the matching motion sensor for 30 s
    Home-->>Owner: Run Apple Home automations
```

The app confirms a park through the Park Location flow, then compares the confirmed coordinate to the device-local
Home geofence. The comparison happens entirely on the iPhone. If the park sits inside the Home geofence, the app
publishes an event; the backend records it with a server-assigned 24-hour expiry. The plugin polls on a configurable
interval (default 60 s, range 30 to 600 s), pulses the matching motion sensor for 30 seconds on each new event id,
and remembers processed event ids in Homebridge's accessory context so a restart cannot replay an automation.

Home Departure follows the same lifecycle off a sibling confirmed-departure signal that requires a paired in-car
Bluetooth beacon to distinguish the car leaving from the phone leaving.

## Components

| Where               | What it holds                                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| iPhone              | The user's Firebase auth session; the Home coordinate and radius, kept in the iOS Keychain; confirmed park coordinates |
| Backend             | Event records (id, type, vehicleId, occurredAt, expiresAt); digests of issued API keys                                 |
| Homebridge or HOOBS | A single `bk_...` API key; processed event ids per accessory                                                           |

The Home coordinate, the confirmed park coordinate, and the geofence radius never leave the iPhone. The backend
learns only that a particular vehicle was at Home at a particular time. The plugin sees the same handful of fields
plus the server-assigned expiry.

## How the plugin and app authenticate

The iPhone app authenticates to the backend with the user's Firebase session. It uses this session to mint, list,
and revoke API keys, and to publish confirmed arrival and departure events. An API key cannot create, enumerate,
or revoke other keys; only a Firebase-authenticated iPhone session can.

The Homebridge plugin authenticates with `Authorization: Bearer bk_...`. The key is scoped to read-only event and
vehicle-name access. It has no command surface and no location surface. The read path requires an active BetterKey
subscription in addition to a valid, unrevoked key, and is rate-limited per key.

## What the plugin never receives

- The Home coordinate, the confirmed park coordinate, or the geofence radius.
- Any address or distance from Home.
- Any OEM telemetry: lock state, fuel, battery, odometer, window state, climate, or trunk.
- Any vehicle command surface: lock, unlock, start, stop, climate, trunk.
- Any live or continuous presence signal. Each arrival and each departure is a one-shot pulse.
- Any Smartcar, OEM, Apple, or Firebase credential.
- Any other user's data. Vehicle ownership is derived from the authenticated key owner, not from a user id supplied
  by the plugin.

## Limitations

- The plugin polls the event endpoint on an interval. There is no push or real-time delivery, so a HomeKit
  automation reacts within one poll cycle of the app publishing an event.
- Events expire 24 hours after `occurredAt`. A Homebridge instance that has been offline longer than that will not
  see events it missed.
- The `bk_...` API key is as sensitive as a password even though its authority is narrow. Anyone with the key can
  read the display names and ids of the owner's vehicles and see when those vehicles arrive and leave home, until
  the key is revoked.
- Homebridge stores plugin configuration in plain text on the host. Homebridge or HOOBS administrators can read
  the stored API key.
- Home Departure requires a paired in-car Bluetooth beacon on the departing vehicle. Without a beacon, the
  Departed-from-Home sensor stays inactive and Home Arrival works as usual.
