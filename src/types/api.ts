export interface Vehicle {
  id: string;
  displayName: string;
  make: string;
  model: string;
  year?: number;
  color: string;
}

export interface VehiclesResponse {
  vehicles: Vehicle[];
}

export const PARKED_AT_HOME_EVENT_TYPE = 'parked_at_home' as const;
export const DEPARTED_FROM_HOME_EVENT_TYPE = 'departed_from_home' as const;
export const HOME_EVENT_TYPES = [PARKED_AT_HOME_EVENT_TYPE, DEPARTED_FROM_HOME_EVENT_TYPE] as const;
export type HomeEventType = (typeof HOME_EVENT_TYPES)[number];

export interface HomeEvent {
  id: string;
  type: HomeEventType;
  vehicleId: string;
  occurredAt: string;
  expiresAt: string;
}

export interface HomeEventsResponse {
  events: HomeEvent[];
}
