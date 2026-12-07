// Everything tenant-specific lives in this file and in tools.ts. Swapping them
// re-skins the agent for another service business; the agent loop, the AG-UI
// transport and the A2UI renderer stay the same.
//
// All of it is DEMO DATA: a fictional company with made-up prices and slots.

export const business = {
  name: "Harbor Plumbing Co. (demo)",
  trade: "plumbing and drain cleaning",
  /** ZIP prefixes the demo company serves. */
  serviceZipPrefixes: ["021", "022", "023"],
  services: [
    { id: "drain_cleaning", label: "Clogged drain", low: 149, high: 349 },
    { id: "leak_repair", label: "Leak or pipe repair", low: 189, high: 520 },
    { id: "water_heater", label: "Water heater problem", low: 229, high: 1900 },
    { id: "toilet_repair", label: "Toilet repair", low: 129, high: 390 },
    { id: "other", label: "Something else", low: 99, high: 600 },
  ],
  /** Added to both ends of the range for same-day emergency visits. */
  emergencyFee: 95,
  windows: [
    { id: "am", label: "8:00 – 11:00 AM" },
    { id: "mid", label: "11:00 AM – 2:00 PM" },
    { id: "pm", label: "2:00 – 5:00 PM" },
  ],
} as const;

export type ServiceId = (typeof business.services)[number]["id"];
