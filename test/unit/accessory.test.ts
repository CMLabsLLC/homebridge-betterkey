import type { PlatformAccessory } from 'homebridge';

import {
  MAXIMUM_DEPARTURE_AGE_MILLISECONDS,
  PULSE_DURATION_MILLISECONDS,
  VehicleAccessory,
} from '../../src/accessory';
import type { BetterKeyPlatform } from '../../src/platform';
import type { HomeEvent, Vehicle } from '../../src/types/api';
import {
  FAKE_CHARACTERISTICS,
  FAKE_SERVICES,
  type FakeAccessory,
  type FakePlatform,
  createFakeAccessory,
  createFakePlatform,
} from './homebridge-fakes';

const VEHICLE: Vehicle = {
  id: 'veh-forester-2023',
  displayName: 'Forester',
  make: 'Subaru',
  model: 'Forester',
  year: 2023,
  color: 'SolidBlack',
};

function makeEvent(overrides: Partial<HomeEvent> = {}): HomeEvent {
  return {
    id: 'evt-1',
    type: 'parked_at_home',
    vehicleId: VEHICLE.id,
    occurredAt: '2026-08-13T14:00:00Z',
    expiresAt: '2026-08-14T14:00:00Z',
    ...overrides,
  };
}

function make(): {
  platform: FakePlatform;
  accessory: FakeAccessory;
  handler: VehicleAccessory;
  motion: () => unknown;
  departureMotion: () => unknown;
} {
  const platform = createFakePlatform();
  const accessory = createFakeAccessory(VEHICLE.displayName);
  const handler = new VehicleAccessory(
    platform as unknown as BetterKeyPlatform,
    accessory as unknown as PlatformAccessory,
    VEHICLE,
  );
  const motion = () => {
    const service = accessory.getServiceById(
      FAKE_SERVICES.MotionSensor,
      'betterkey-parked-at-home',
    );
    return service?.characteristics.get(FAKE_CHARACTERISTICS.MotionDetected);
  };
  const departureMotion = () =>
    accessory
      .getServiceById(FAKE_SERVICES.MotionSensor, 'betterkey-departed-from-home')
      ?.characteristics.get(FAKE_CHARACTERISTICS.MotionDetected);
  return { platform, accessory, handler, motion, departureMotion };
}

describe('VehicleAccessory', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] });
    jest.setSystemTime(new Date('2026-08-13T14:22:03Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('registers a MotionSensor service and starts inactive', () => {
    const { motion } = make();
    expect(motion()).toBe(false);
  });

  it('pulses the motion sensor active for 30 seconds on a new event', () => {
    const { handler, motion } = make();

    const outcome = handler.handleEvent(makeEvent());

    expect(outcome).toBe('pulsed');
    expect(motion()).toBe(true);

    jest.advanceTimersByTime(PULSE_DURATION_MILLISECONDS - 1);
    expect(motion()).toBe(true);

    jest.advanceTimersByTime(1);
    expect(motion()).toBe(false);
  });

  it('does not pulse for an event id that has already been processed', () => {
    const { handler, motion } = make();

    expect(handler.handleEvent(makeEvent())).toBe('pulsed');
    jest.advanceTimersByTime(PULSE_DURATION_MILLISECONDS);
    expect(motion()).toBe(false);

    expect(handler.handleEvent(makeEvent())).toBe('seen');
    expect(motion()).toBe(false);
  });

  it('persists processed event ids to accessory.context to survive restarts', () => {
    const platform = createFakePlatform();
    const accessory = createFakeAccessory(VEHICLE.displayName);
    const first = new VehicleAccessory(
      platform as unknown as BetterKeyPlatform,
      accessory as unknown as PlatformAccessory,
      VEHICLE,
    );
    first.handleEvent(makeEvent({ id: 'evt-persistent' }));

    expect(accessory.context.processedEvents).toEqual([
      { id: 'evt-persistent', expiresAtMs: Date.parse('2026-08-14T14:00:00Z') },
    ]);

    // Simulate a Homebridge restart: same accessory (context survives), fresh handler.
    const second = new VehicleAccessory(
      platform as unknown as BetterKeyPlatform,
      accessory as unknown as PlatformAccessory,
      VEHICLE,
    );
    const outcome = second.handleEvent(makeEvent({ id: 'evt-persistent' }));

    expect(outcome).toBe('seen');
    const service = accessory.getServiceById(
      FAKE_SERVICES.MotionSensor,
      'betterkey-parked-at-home',
    );
    expect(service?.characteristics.get(FAKE_CHARACTERISTICS.MotionDetected)).toBe(false);
  });

  it('skips expired events without pulsing and without recording them', () => {
    const { handler, motion, accessory } = make();

    const outcome = handler.handleEvent(
      makeEvent({ id: 'evt-expired', expiresAt: '2026-08-13T14:00:00Z' }),
    );

    expect(outcome).toBe('expired');
    expect(motion()).toBe(false);
    expect(accessory.context.processedEvents ?? []).toEqual([]);
  });

  it('skips events with an unparseable expiresAt timestamp', () => {
    const { handler, motion } = make();

    const outcome = handler.handleEvent(makeEvent({ expiresAt: 'not-a-timestamp' }));

    expect(outcome).toBe('invalid_timestamp');
    expect(motion()).toBe(false);
  });

  it('prunes expired processed ids so the store cannot grow unboundedly', () => {
    const { handler, accessory } = make();

    handler.handleEvent(makeEvent({ id: 'evt-old', expiresAt: '2026-08-13T14:30:00Z' }));
    expect(accessory.context.processedEvents).toHaveLength(1);

    jest.setSystemTime(new Date('2026-08-13T15:00:00Z'));
    handler.handleEvent(makeEvent({ id: 'evt-new', expiresAt: '2026-08-14T15:00:00Z' }));

    const stored = accessory.context.processedEvents as { id: string }[];
    expect(stored.map((entry) => entry.id)).toEqual(['evt-new']);
  });

  it('extends the pulse when a second new event arrives before the first resets', () => {
    const { handler, motion } = make();

    handler.handleEvent(makeEvent({ id: 'evt-a' }));
    jest.advanceTimersByTime(PULSE_DURATION_MILLISECONDS - 5_000);
    expect(motion()).toBe(true);

    handler.handleEvent(makeEvent({ id: 'evt-b' }));
    // The 30s window restarts from the second event, not the first.
    jest.advanceTimersByTime(PULSE_DURATION_MILLISECONDS - 1);
    expect(motion()).toBe(true);
    jest.advanceTimersByTime(1);
    expect(motion()).toBe(false);
  });

  describe('departures', () => {
    const departure = (overrides: Partial<HomeEvent> = {}) =>
      makeEvent({
        id: 'dfh-1',
        type: 'departed_from_home',
        occurredAt: '2026-08-13T14:21:00Z',
        ...overrides,
      });

    it('pulses only the sensor for its own event type', () => {
      const { handler, motion, departureMotion } = make();

      expect(handler.handleEvent(departure())).toBe('pulsed');
      expect([motion(), departureMotion()]).toEqual([false, true]);
      jest.advanceTimersByTime(PULSE_DURATION_MILLISECONDS);

      expect(handler.handleEvent(makeEvent())).toBe('pulsed');
      expect([motion(), departureMotion()]).toEqual([true, false]);
    });

    it('resets each sensor on its own timer', () => {
      const { handler, motion, departureMotion } = make();

      handler.handleEvent(makeEvent());
      jest.advanceTimersByTime(10_000);
      handler.handleEvent(departure());

      jest.advanceTimersByTime(PULSE_DURATION_MILLISECONDS - 10_000);
      expect([motion(), departureMotion()]).toEqual([false, true]);
      jest.advanceTimersByTime(10_000);
      expect([motion(), departureMotion()]).toEqual([false, false]);
    });

    it('clears both timers on shutdown', () => {
      const { handler } = make();
      handler.handleEvent(makeEvent());
      handler.handleEvent(departure());
      expect(jest.getTimerCount()).toBe(2);
      handler.shutdown();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('ignores a stale departure but still delivers an arrival of the same age', () => {
      const { handler, departureMotion } = make();
      const at = (age: number) => new Date(Date.now() - age).toISOString();
      const tooOld = at(MAXIMUM_DEPARTURE_AGE_MILLISECONDS + 1);

      expect(handler.handleEvent(departure({ occurredAt: tooOld }))).toBe('stale');
      expect(departureMotion()).toBe(false);
      expect(handler.handleEvent(makeEvent({ occurredAt: tooOld }))).toBe('pulsed');
      expect(
        handler.handleEvent(departure({ occurredAt: at(MAXIMUM_DEPARTURE_AGE_MILLISECONDS) })),
      ).toBe('pulsed');
    });

    it('rejects a departure with an unparseable occurredAt', () => {
      const { handler } = make();
      expect(handler.handleEvent(departure({ occurredAt: 'nope' }))).toBe('invalid_timestamp');
    });

    it('does not replay a departure after a restart', () => {
      const { platform, accessory, handler } = make();
      handler.handleEvent(departure());
      const restarted = new VehicleAccessory(
        platform as unknown as BetterKeyPlatform,
        accessory as unknown as PlatformAccessory,
        VEHICLE,
      );
      expect(restarted.handleEvent(departure())).toBe('seen');
    });

    it('adds the departure sensor to a cached 0.2.0 accessory without replacing the arrival one', () => {
      const accessory = createFakeAccessory(VEHICLE.displayName);
      const arrival = accessory.addService(
        FAKE_SERVICES.MotionSensor,
        'Forester Parked at Home',
        'betterkey-parked-at-home',
      );
      new VehicleAccessory(
        createFakePlatform() as unknown as BetterKeyPlatform,
        accessory as unknown as PlatformAccessory,
        VEHICLE,
      );

      const sensors = accessory.services.filter((s) => s.type === FAKE_SERVICES.MotionSensor);
      expect(sensors).toHaveLength(2);
      expect(sensors[0]).toBe(arrival);
      expect(arrival.characteristics.has(FAKE_CHARACTERISTICS.ConfiguredName)).toBe(false);
      expect(sensors[1].subtype).toBe('betterkey-departed-from-home');
      expect(sensors[1].characteristics.get(FAKE_CHARACTERISTICS.ConfiguredName)).toBe(
        'Forester Departed from Home',
      );
    });
  });
});
