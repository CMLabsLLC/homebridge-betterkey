import type { PlatformAccessory, Service } from 'homebridge';

import type { BetterKeyPlatform } from './platform';
import {
  DEPARTED_FROM_HOME_EVENT_TYPE,
  type HomeEvent,
  type HomeEventType,
  PARKED_AT_HOME_EVENT_TYPE,
  type Vehicle,
} from './types/api';

/** Service subtypes are part of HomeKit identity. Changing one breaks existing automations. */
const SENSORS: Record<HomeEventType, { subtype: string; label: string }> = {
  [PARKED_AT_HOME_EVENT_TYPE]: { subtype: 'betterkey-parked-at-home', label: 'Parked at Home' },
  [DEPARTED_FROM_HOME_EVENT_TYPE]: {
    subtype: 'betterkey-departed-from-home',
    label: 'Departed from Home',
  },
};

/** How long the motion sensor stays active per event. Chosen for HomeKit automation triggers. */
export const PULSE_DURATION_MILLISECONDS = 30_000;

/**
 * Departures older than this never pulse. After an outage or upgrade, an hours-old departure
 * could otherwise run "leaving home" automations while someone is home. Covers the longest poll
 * interval (10 minutes) plus time for the iPhone to confirm and publish the departure.
 */
export const MAXIMUM_DEPARTURE_AGE_MILLISECONDS = 15 * 60_000;

interface StoredProcessedEvent {
  id: string;
  expiresAtMs: number;
}

/** Result of dispatching one event, exposed for tests and verbose logging. */
export type EventOutcome = 'pulsed' | 'seen' | 'expired' | 'stale' | 'invalid_timestamp';

/** One motion sensor that turns on briefly per event, with its own reset timer. */
class PulseSensor {
  private clearTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly platform: BetterKeyPlatform,
    private readonly service: Service,
  ) {
    service.updateCharacteristic(platform.Characteristic.MotionDetected, false);
  }

  pulse(): void {
    this.service.updateCharacteristic(this.platform.Characteristic.MotionDetected, true);
    this.shutdown();
    this.clearTimer = setTimeout(() => {
      this.service.updateCharacteristic(this.platform.Characteristic.MotionDetected, false);
      this.clearTimer = undefined;
    }, PULSE_DURATION_MILLISECONDS);
    if (typeof this.clearTimer === 'object' && this.clearTimer && 'unref' in this.clearTimer) {
      (this.clearTimer as { unref: () => void }).unref();
    }
  }

  shutdown(): void {
    if (this.clearTimer) {
      clearTimeout(this.clearTimer);
      this.clearTimer = undefined;
    }
  }
}

export class VehicleAccessory {
  private readonly sensors: Record<HomeEventType, PulseSensor>;
  private readonly processed = new Map<string, number>();

  constructor(
    private readonly platform: BetterKeyPlatform,
    private readonly accessory: PlatformAccessory,
    private readonly vehicle: Vehicle,
  ) {
    const model = vehicle.year ? `${vehicle.model} (${vehicle.year})` : vehicle.model;
    accessory
      .getService(this.platform.Service.AccessoryInformation)!
      .setCharacteristic(this.platform.Characteristic.Manufacturer, vehicle.make)
      .setCharacteristic(this.platform.Characteristic.Model, model)
      .setCharacteristic(this.platform.Characteristic.SerialNumber, vehicle.id);

    this.sensors = {
      [PARKED_AT_HOME_EVENT_TYPE]: this.createSensor(PARKED_AT_HOME_EVENT_TYPE),
      [DEPARTED_FROM_HOME_EVENT_TYPE]: this.createSensor(DEPARTED_FROM_HOME_EVENT_TYPE),
    };

    const stored = accessory.context.processedEvents;
    if (Array.isArray(stored)) {
      for (const entry of stored as unknown[]) {
        if (
          entry !== null &&
          typeof entry === 'object' &&
          typeof (entry as StoredProcessedEvent).id === 'string' &&
          Number.isFinite((entry as StoredProcessedEvent).expiresAtMs)
        ) {
          const { id, expiresAtMs } = entry as StoredProcessedEvent;
          this.processed.set(id, expiresAtMs);
        }
      }
    }
  }

  get vehicleId(): string {
    return this.vehicle.id;
  }

  get displayName(): string {
    return this.vehicle.displayName;
  }

  /**
   * Dispatch one event from the poll response. New events pulse the matching sensor active for
   * {@link PULSE_DURATION_MILLISECONDS}; already-processed events are ignored so a restart or
   * a duplicate poll response cannot replay the same automation.
   */
  handleEvent(event: HomeEvent, now: Date = new Date()): EventOutcome {
    this.pruneExpired(now);

    if (this.processed.has(event.id)) {
      return 'seen';
    }

    const expiresAtMs = Date.parse(event.expiresAt);
    if (!Number.isFinite(expiresAtMs)) {
      return 'invalid_timestamp';
    }
    if (expiresAtMs <= now.getTime()) {
      return 'expired';
    }
    if (event.type === DEPARTED_FROM_HOME_EVENT_TYPE) {
      const occurredAtMs = Date.parse(event.occurredAt);
      if (!Number.isFinite(occurredAtMs)) {
        return 'invalid_timestamp';
      }
      if (now.getTime() - occurredAtMs > MAXIMUM_DEPARTURE_AGE_MILLISECONDS) {
        return 'stale';
      }
    }

    this.processed.set(event.id, expiresAtMs);
    this.persist();
    this.sensors[event.type].pulse();
    return 'pulsed';
  }

  /** Cancel any pending motion-reset timers. Called on Homebridge shutdown. */
  shutdown(): void {
    for (const sensor of Object.values(this.sensors)) {
      sensor.shutdown();
    }
  }

  private createSensor(type: HomeEventType): PulseSensor {
    const { MotionSensor } = this.platform.Service;
    const { ConfiguredName, Name } = this.platform.Characteristic;
    const { subtype, label } = SENSORS[type];
    const serviceName = `${this.vehicle.displayName} ${label}`;

    let service = this.accessory.getServiceById(MotionSensor, subtype);
    if (!service) {
      service = this.accessory.addService(MotionSensor, serviceName, subtype);
      // Apple Home uses ConfiguredName to tell apart services on one accessory. Set it only on
      // creation so a name the user later picks in Apple Home is kept.
      service.addOptionalCharacteristic(ConfiguredName);
      service.setCharacteristic(ConfiguredName, serviceName);
    }
    service.setCharacteristic(Name, serviceName);
    return new PulseSensor(this.platform, service);
  }

  private pruneExpired(now: Date): void {
    const nowMs = now.getTime();
    let changed = false;
    for (const [id, expiresAtMs] of this.processed) {
      if (expiresAtMs <= nowMs) {
        this.processed.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.persist();
    }
  }

  private persist(): void {
    const entries: StoredProcessedEvent[] = [];
    for (const [id, expiresAtMs] of this.processed) {
      entries.push({ id, expiresAtMs });
    }
    this.accessory.context.processedEvents = entries;
  }
}
