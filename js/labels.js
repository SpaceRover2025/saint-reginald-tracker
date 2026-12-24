import { stops } from './flight.js';
import { cities, towns } from './cities.js';

// Labels are separate from NASA's unlabelled imagery at every level of detail.
const waters = [
  ['Gulf of Mexico', 25.1, -90.1, 1],
  ['Lake Ontario', 43.65, -77.9, 1],
  ['North Atlantic Ocean', 29, -42, 2],
  ['South Atlantic Ocean', -27, -16, 2],
  ['Arctic Ocean', 82, 146, 2],
  ['North Pacific Ocean', 26, -159, 2],
  ['South Pacific Ocean', -26, -133, 2],
  ['Indian Ocean', -19, 79, 2],
  ['Southern Ocean', -62, 53, 2],
  ['Caribbean Sea', 14.7, -75, 3],
  ['Mediterranean Sea', 35.8, 17.9, 3],
  ['Hudson Bay', 59, -85, 3],
  ['Greenland Sea', 75, -4, 3],
  ['Bering Sea', 57, 178, 3],
  ['Arabian Sea', 14.3, 64.5, 3],
  ['Bay of Bengal', 14.4, 87.9, 3],
  ['Tasman Sea', -40.8, 159.8, 3],
  ['Coral Sea', -17, 154, 3],
  ['North Sea', 56, 3, 4],
  ['Lake Superior', 47.75, -87.7, 4],
  ['Lake Michigan', 44, -87, 4],
  ['Lake Huron', 44.7, -82.3, 4],
  ['Lake Erie', 42.2, -81.2, 4],
  ['Black Sea', 43.5, 34, 4],
  ['Caspian Sea', 41.6, 51, 4],
  ['Red Sea', 20, 38.5, 4]
];
const features = [
  ['North Pole', 90, 0, 2], ['South Pole', -90, 0, 2],
  ['Sahara', 23, 11, 3], ['Amazon Rainforest', -5, -63, 3],
  ['Himalayas', 29, 84, 3], ['Andes', -17, -69, 3],
  ['Rocky Mountains', 45, -112, 3], ['Alps', 46.4, 10, 4],
  ['Mount Everest', 27.988, 86.925, 4], ['Grand Canyon', 36.11, -112.1, 4],
  ['Great Barrier Reef', -18.3, 147.7, 4], ['Mount Fuji', 35.36, 138.73, 4],
  ['Kilimanjaro', -3.07, 37.36, 4], ['Denali', 63.07, -151, 4],
  ['Great Pyramid of Giza', 29.979, 31.134, 4], ['Uluru', -25.34, 131.04, 4]
];

function points(data, type) {
  return data.map(([name, lat, lon, priority]) => ({name, lat, lon, type, priority}));
}
export const labels = [
  ...points(waters, 'water'), ...points(features, 'landmark'),
  ...stops.map(({name, lat, lon, weight}) => ({
    name, lat, lon, type: 'city', priority: weight >= 10 ? 2 : weight >= 6 ? 3 : 4
  })),
  ...cities.map(([name, lat, lon]) => ({name, lat, lon, type: 'city', priority: 4})),
  ...towns.map(([name, lat, lon]) => ({name, lat, lon, type: 'city', priority: 5}))
].sort((a, b) => a.priority - b.priority);
