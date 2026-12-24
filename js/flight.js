import { itinerary } from './route.js';

export const launch = Date.UTC(2026, 11, 24, 9);
export const finish = Date.UTC(2026, 11, 25, 12);
export const giftTotal = 8_126_202_612;
const earthRadius = 6371.0088;
const rad = Math.PI / 180;
const home = {
  name: 'North Pole', country: 'Arctic', zone: 'UTC', offset: 0,
  lat: 90, lon: 0, weight: 0
};

// One shared schedule. A city is a checkpoint for an entire delivery region.
export const stops = itinerary.map(([seconds, name, country, lat, lon, zone, offset, weight, region, regionName]) => ({
  at: launch + seconds * 1000, name, country, lat, lon, zone, offset, weight, region, regionName
}));
const route = [{...home, at: launch}, ...stops, {...home, at: finish}];
const totalWeight = stops.reduce((sum, p) => sum + p.weight, 0);

function unit(p) {
  const a = p.lat * rad, b = p.lon * rad;
  return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)];
}

function bearing(p, q) {
  const lat = p.lat * rad, dest = q.lat * rad, dl = (q.lon - p.lon) * rad;
  const east = Math.sin(dl) * Math.cos(dest);
  const north = Math.cos(lat) * Math.sin(dest) - Math.sin(lat) * Math.cos(dest) * Math.cos(dl);
  return (Math.atan2(east, north) / rad + 360) % 360;
}

// Great-circle interpolation takes the short way across the date line.
function position(leg, fraction) {
  const {a, b, arc} = leg;
  const start = Math.sin((1 - fraction) * arc);
  const end = Math.sin(fraction * arc);
  const x = start*a[0] + end*b[0], y = start*a[1] + end*b[1], z = start*a[2] + end*b[2];
  return {lat: Math.atan2(z, Math.hypot(x, y)) / rad, lon: Math.atan2(y, x) / rad};
}

let mileage = 0, weight = 0;
const legs = route.slice(1).map((next, i) => {
  const previous = route[i], a = unit(previous), b = unit(next);
  const arc = Math.acos(Math.max(-1, Math.min(1, a[0]*b[0] + a[1]*b[1] + a[2]*b[2])));
  const km = arc * earthRadius;
  const depart = previous.at + (i === 0 ? 0 : 10_000);
  const duration = next.at - depart;
  const gifts = Math.round(weight / totalWeight * giftTotal);
  weight += previous.weight;
  const target = Math.round(weight / totalWeight * giftTotal);
  const distance = mileage;
  mileage += km;
  return {a, b, arc, km, depart, duration, previous, next, gifts, target, distance};
});

export function flightAt(now = Date.now()) {
  const phase = now < launch ? 'countdown' : now >= finish ? 'complete' : 'flight';
  let lo = 0, hi = legs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (legs[mid].next.at <= now) lo = mid + 1;
    else hi = mid;
  }
  const leg = legs[lo];
  const {previous, next, depart, duration} = leg;
  const done = phase === 'complete';
  const current = done ? next : now < depart ? previous : null;
  const fraction = Math.max(0, Math.min(1, (now - depart) / duration));
  const {lat, lon} = current || position(leg, fraction);
  // Start counting a region's gifts only once its local delivery window opens.
  // Complete the final drop before the sleigh heads home from Pago Pago.
  const endOfRegion = next.at === finish ? depart : next.at;
  const delivery = Math.max(0, Math.min(1, (now - previous.at) / (endOfRegion - previous.at)));
  const presents = Math.floor(leg.gifts + (leg.target - leg.gifts) * delivery);
  return {
    now, phase, launch, finish, current, previous, next, eta: next.at,
    lat, lon, heading: done ? 0 : bearing({lat, lon}, next),
    speed: current ? 0 : leg.km * 3_600_000 / duration,
    distance: leg.distance + fraction * leg.km, presents,
    progress: Math.max(0, Math.min(1, (now - launch) / (finish - launch))),
    stopCount: lo, totalStops: stops.length
  };
}
