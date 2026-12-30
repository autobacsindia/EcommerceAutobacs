/**
 * Car makes and models shoppers type that our catalogue may not list.
 *
 * The spelling corrector only knows the words in our own products and vehicles, so
 * a real car we have no parts for looks exactly like a typo of one we do ("Tigor"
 * is one letter from "Tiger"). These words are never treated as misspelled: a
 * shopper asking for one car must not be shown another car's parts as the answer.
 *
 * Only cars missing from the Vehicle collection matter here; it protects the rest.
 */
export const KNOWN_VEHICLE_WORDS = [
  // Makes
  'tata', 'citroen', 'renault', 'nissan', 'lexus', 'jaguar', 'volvo', 'tesla', 'isuzu', 'datsun',
  'chevrolet', 'fiat', 'force', 'lamborghini', 'ferrari', 'maserati', 'bentley', 'subaru', 'mazda',
  // Tata
  'altroz', 'tiago', 'tigor', 'punch', 'nexon', 'harrier', 'safari', 'curvv', 'sierra', 'hexa', 'sumo',
  // Mahindra
  'marazzo', 'scorpio', 'xylo', 'alturas',
  // Maruti Suzuki
  'celerio', 'dzire', 'ignis', 'fronx', 'alto', 'eeco', 'gypsy', 'wagonr', 'vitara', 'victoris',
  // Hyundai / Kia
  'exter', 'aura', 'alcazar', 'tucson', 'ioniq', 'elantra', 'kona', 'carnival', 'syros', 'sportage',
  // Toyota
  'glanza', 'rumion', 'taisor', 'hyryder', 'vellfire', 'yaris', 'urban',
  // Renault / Nissan
  'kwid', 'kiger', 'triber', 'duster', 'magnite', 'kicks', 'patrol', 'terrano', 'navara',
  // MG
  'hector', 'astor', 'gloster', 'comet', 'windsor', 'majestor',
  // Jeep / Ford / others
  'compass', 'meridian', 'gladiator', 'cherokee', 'bronco', 'raptor', 'freestyle', 'everest',
  'outlander', 'montero', 'triton', 'elevate', 'kodiaq', 'superb', 'kylaq', 'tiguan', 'passat',
  'basalt', 'trailblazer', 'cruze', 'beat',
];
