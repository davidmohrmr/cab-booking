// ============================================================================
//  FACTORY DEFAULTS.  These are only the *starting* values used the first time
//  the app runs. After that the owner changes everything from the dashboard:
//      Driver dashboard  ->  Settings   (/driver/settings)
//  and the values are saved in the database. Editing this file later has no
//  effect on an existing database (unless you click "Reset to defaults").
//  Items marked  <-- CHANGE ME  are placeholders.
// ============================================================================
module.exports = {
  businessName: 'One Transportation',        // <-- CHANGE ME (in Settings)
  businessPhone: '(555) 555-0123',           // <-- CHANGE ME  shown to customers
  serviceArea: 'Your city and surrounding areas', // <-- CHANGE ME
  timezone: 'America/New_York',              // IANA name, e.g. America/Chicago

  // One entry per driver/cab. The NUMBER of names = how many rides can overlap.
  drivers: ['Driver 1'],                     // <-- CHANGE ME

  bufferMinutes: 15,        // padding added after every ride (return / breathing room)
  minAdvanceMinutes: 60,    // minimum notice for an online booking
  maxAdvanceDays: 60,       // how far ahead customers may book
  slotStepMinutes: 30,      // start times offered every N minutes
  maxPassengers: 4,

  // Trip types customers choose from. A ride blocks a driver for
  // (trip minutes + buffer). Default standard trip: 30 + 15 = 45 min.
  tripTypes: [
    { key: 'short', label: 'Short trip', minutes: 20 },
    { key: 'standard', label: 'Standard trip', minutes: 30 },
    { key: 'long', label: 'Long trip', minutes: 60 },
    { key: 'airport', label: 'Airport run', minutes: 90 },
  ],
  defaultTripType: 'standard',
  allowCustomLength: true,  // let customers type their own estimated trip length
  maxCustomMinutes: 240,

  // Business hours by weekday, 24-hour "HH:MM"; null = closed that day.
  // A ride may START from `open` up to (not including) `close`.
  hours: {
    sun: { open: '08:00', close: '20:00' },
    mon: { open: '06:00', close: '22:00' },
    tue: { open: '06:00', close: '22:00' },
    wed: { open: '06:00', close: '22:00' },
    thu: { open: '06:00', close: '22:00' },
    fri: { open: '06:00', close: '23:00' },
    sat: { open: '08:00', close: '23:00' },
  },
};
