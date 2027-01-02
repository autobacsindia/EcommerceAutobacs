import { DISTRICT_CITIES } from '../services/locations/indiaPlaces.js';

/**
 * The only places an order can be shown to "ship from".
 *
 * A fixed list ON PURPOSE. This text reaches customers (order page, tracking, email,
 * WhatsApp, app alert), and it is picked by the people who work with suppliers all day:
 * a typing box would sooner or later carry a supplier's name or street to a customer.
 * Everything that saves or shows a city goes through canonicalCity(), so nothing outside
 * this list can ever be stored or sent.
 *
 * Two parts, both in our code: the cities below, then one city per Indian district
 * (services/locations/indiaPlaces.js, from the government directory). A supplier's exact
 * town, and any place staff add, are for the team only: the customer reads the city here.
 *
 * Indian cities only: a supplier abroad stays blank, and its orders keep the general
 * "nationwide warehouse network" wording.
 */
const CITIES = Object.freeze([
  'Agra', 'Ahmedabad', 'Ajmer', 'Alappuzha', 'Aligarh', 'Ambala', 'Amritsar', 'Anand', 'Asansol', 'Aurangabad',
  'Bareilly', 'Belagavi', 'Bengaluru', 'Bharuch', 'Bhavnagar', 'Bhilai', 'Bhiwandi', 'Bhopal', 'Bhubaneswar', 'Bikaner',
  'Chandigarh', 'Chennai', 'Coimbatore', 'Cuttack', 'Dehradun', 'Delhi', 'Dhanbad', 'Dharwad', 'Durgapur',
  'Erode', 'Faridabad', 'Firozabad', 'Gandhidham', 'Gandhinagar', 'Ghaziabad', 'Goa', 'Gorakhpur', 'Greater Noida', 'Guntur', 'Gurugram',
  'Guwahati', 'Gwalior', 'Haldwani', 'Haridwar', 'Hisar', 'Hosur', 'Howrah', 'Hubballi', 'Hyderabad', 'Imphal', 'Indore',
  'Jabalpur', 'Jaipur', 'Jalandhar', 'Jammu', 'Jamnagar', 'Jamshedpur', 'Jhansi', 'Jodhpur',
  'Kannur', 'Kanpur', 'Karnal', 'Kochi', 'Kolhapur', 'Kolkata', 'Kollam', 'Kota', 'Kottayam', 'Kozhikode',
  'Lucknow', 'Ludhiana', 'Madurai', 'Malappuram', 'Mangaluru', 'Manesar', 'Mathura', 'Meerut', 'Mohali', 'Moradabad', 'Mumbai', 'Mysuru',
  'Nagpur', 'Nashik', 'Navi Mumbai', 'Noida', 'Palakkad', 'Panipat', 'Panchkula', 'Patiala', 'Patna', 'Prayagraj', 'Puducherry', 'Pune',
  'Raipur', 'Rajkot', 'Ranchi', 'Rohtak', 'Roorkee', 'Rourkela', 'Rudrapur', 'Saharanpur', 'Salem', 'Shillong', 'Shimla', 'Siliguri',
  'Solapur', 'Sonipat', 'Srinagar', 'Surat', 'Thane', 'Thiruvananthapuram', 'Thrissur', 'Tiruchirappalli', 'Tirunelveli', 'Tirupati', 'Tiruppur',
  'Udaipur', 'Ujjain', 'Vadodara', 'Vapi', 'Varanasi', 'Vellore', 'Vijayawada', 'Visakhapatnam', 'Warangal',
]);

// Older or shorter names people still use (company settings, typed searches).
const ALIASES = new Map(Object.entries({
  'new delhi': 'Delhi', bangalore: 'Bengaluru', gurgaon: 'Gurugram', cochin: 'Kochi', ernakulam: 'Kochi', bombay: 'Mumbai',
  calcutta: 'Kolkata', madras: 'Chennai', calicut: 'Kozhikode', trivandrum: 'Thiruvananthapuram', mysore: 'Mysuru',
  mangalore: 'Mangaluru', baroda: 'Vadodara', trichur: 'Thrissur', trichy: 'Tiruchirappalli', hubli: 'Hubballi',
  belgaum: 'Belagavi', allahabad: 'Prayagraj', pondicherry: 'Puducherry', vizag: 'Visakhapatnam',
}));

const keyOf = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
// The cities above and their older names win, so nothing already saved reads differently.
const taken = new Set([...CITIES.map(keyOf), ...ALIASES.keys()]);
export const SHIPS_FROM_CITIES = Object.freeze([...CITIES, ...DISTRICT_CITIES.filter((c) => !taken.has(keyOf(c)))]
  .sort((a, b) => a.localeCompare(b, 'en')));
const BY_KEY = new Map(SHIPS_FROM_CITIES.map((c) => [keyOf(c), c]));

/** The city exactly as customers read it, or '' for anything not on the list. */
export const canonicalCity = (v) => BY_KEY.get(keyOf(v)) || ALIASES.get(keyOf(v)) || '';
