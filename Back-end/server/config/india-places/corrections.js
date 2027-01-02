/**
 * What the directory's own spelling needs before people see it (scripts/build-india-places.js).
 * Common English names, the older names people still search, and the cities the supplier
 * list has always had, each pinned to its district.
 */
export const STATE_NAMES = {
  'The Dadra And Nagar Haveli And Daman And Diu': 'Dadra and Nagar Haveli and Daman and Diu',
  'Andaman And Nicobar Islands': 'Andaman and Nicobar Islands',
  'Jammu And Kashmir': 'Jammu and Kashmir',
};

/** Directory name → the name shown. */
export const DISTRICT_NAMES = {
  // Odisha is listed by its Odia spelling.
  Anugola: 'Angul', Baleshwar: 'Balasore', Baragada: 'Bargarh', Debagada: 'Deogarh', Jagatsinghapur: 'Jagatsinghpur',
  Kandhamala: 'Kandhamal', Kataka: 'Cuttack', Nayagada: 'Nayagarh', Sundaragada: 'Sundargarh',
  Ntr: 'NTR', 'S.A.S Nagar': 'S.A.S. Nagar (Mohali)', 'Leh Ladakh': 'Leh', 'Lakshadweep District': 'Lakshadweep',
  Jangoan: 'Jangaon', Marigaon: 'Morigaon', 'East Singhbum': 'East Singhbhum', Mahesana: 'Mehsana',
  'Banas Kantha': 'Banaskantha', 'Sabar Kantha': 'Sabarkantha', Chhotaudepur: 'Chhota Udaipur', Kachchh: 'Kutch',
  'Lahaul And Spiti': 'Lahaul and Spiti', Nicobars: 'Nicobar', 'South Andamans': 'South Andaman',
  'Bara Banki': 'Barabanki',
};

/** Shown name → other names people search it by. */
export const DISTRICT_ALIASES = {
  Kozhikode: ['Calicut'], Thiruvananthapuram: ['Trivandrum'], Thrissur: ['Trichur'], Kannur: ['Cannanore'], Kollam: ['Quilon'],
  Alappuzha: ['Alleppey'], Palakkad: ['Palghat'], Ernakulam: ['Kochi', 'Cochin'], Wayanad: ['Wynad'],
  'Chhatrapati Sambhajinagar': ['Aurangabad'], Ahilyanagar: ['Ahmednagar'], Dharashiv: ['Osmanabad'], Prayagraj: ['Allahabad'],
  Ayodhya: ['Faizabad'], Gurugram: ['Gurgaon'], Nuh: ['Mewat'], 'Gautam Buddha Nagar': ['Noida'], 'S.A.S. Nagar (Mohali)': ['Mohali'],
  'Shahid Bhagat Singh Nagar': ['Nawanshahr'], Rupnagar: ['Ropar'], Narmadapuram: ['Hoshangabad'], Mysuru: ['Mysore'],
  Belagavi: ['Belgaum'], Ballari: ['Bellary'], Kalaburagi: ['Gulbarga'], Shivamogga: ['Shimoga'], Tumakuru: ['Tumkur'],
  Vijayapura: ['Bijapur'], Chikkamagaluru: ['Chikmagalur'], Kodagu: ['Coorg'], 'Dakshina Kannada': ['Mangaluru', 'Mangalore'],
  'Uttara Kannada': ['Karwar'], 'Bengaluru Urban': ['Bangalore'], 'Bengaluru Rural': ['Bangalore'], 'Bengaluru South': ['Ramanagara'],
  Thoothukkudi: ['Tuticorin'], Kanniyakumari: ['Kanyakumari', 'Nagercoil'], 'The Nilgiris': ['Ooty'], Tiruchirappalli: ['Trichy'],
  'NTR': ['Vijayawada'], 'Sri Potti Sriramulu Nellore': ['Nellore'], 'Dr. B.R. Ambedkar Konaseema': ['Konaseema'],
  'Kumuram Bheem Asifabad': ['Asifabad'], Khordha: ['Bhubaneswar'], Cuttack: ['Katak'], 'East Singhbhum': ['Jamshedpur'],
  'Kamrup Metro': ['Guwahati'], Sribhumi: ['Karimganj'], Kheri: ['Lakhimpur Kheri'], 'Dakshin Bastar Dantewada': ['Dantewada'],
  Kabeerdham: ['Kawardha'], 'Udham Singh Nagar': ['Rudrapur'], Ganganagar: ['Sri Ganganagar'],
};

/** "Town|District" → other names people search it by. */
export const PLACE_ALIASES = {
  'Kozhikode|Kozhikode': ['Calicut'], 'Thiruvananthapuram|Thiruvananthapuram': ['Trivandrum'], 'Thrissur|Thrissur': ['Trichur'],
  'Kannur|Kannur': ['Cannanore'], 'Kollam|Kollam': ['Quilon'], 'Alappuzha|Alappuzha': ['Alleppey'], 'Palakkad|Palakkad': ['Palghat'],
  'Kochi|Ernakulam': ['Cochin'], 'Thalassery|Kannur': ['Tellicherry'], 'Sulthan Bathery|Wayanad': ['Sultan Battery'],
  'Bengaluru|Bengaluru Urban': ['Bangalore'], 'Mysuru|Mysuru': ['Mysore'], 'Mangaluru|Dakshina Kannada': ['Mangalore'],
  'Hubballi|Dharwad': ['Hubli'], 'Belagavi|Belagavi': ['Belgaum'], 'Gurugram|Gurugram': ['Gurgaon'], 'Mumbai|Mumbai': ['Bombay'],
  'Kolkata|Kolkata': ['Calcutta'], 'Chennai|Chennai': ['Madras'], 'Vadodara|Vadodara': ['Baroda'], 'Prayagraj|Prayagraj': ['Allahabad'],
  'Tiruchirappalli|Tiruchirappalli': ['Trichy'], 'Puducherry|Puducherry': ['Pondicherry'], 'Visakhapatnam|Visakhapatnam': ['Vizag'],
  'Aurangabad|Chhatrapati Sambhajinagar': ['Chhatrapati Sambhajinagar'],
};

/** Directory name → the name read instead (then cleaned like any other). */
export const PLACE_NAMES = {
  'Nagbhid Muncipal Council': 'Nagbhid', 'Porabandar City': 'Porbandar', Godharacity: 'Godhra', Gadraroad: 'Gadra Road', Mertaroad: 'Merta Road',
  'Murwara - Katni': 'Katni', 'Murwara Or Katni': 'Katni', Sulthanbathery: 'Sulthan Bathery', 'Dadra & Nagar Haveli': 'Dadra',
  'Pt Deen Dayal Nagar(Mughalsarai)': 'Pandit Deendayal Upadhyay Nagar (Mughalsarai)', 'Pt. Deen Dayal Upadhyaya Nagar': 'Pandit Deendayal Upadhyay Nagar',
  Sirmour: 'Sirmaur', 'B Pochampally': 'Pochampally', Purnea: 'Purnia', Vasmath: 'Basmath', Fulambri: 'Phulambri', Omarga: 'Umarga',
  Pharasgaon: 'Farasgaon', Dhaulpur: 'Dholpur', Vishnupur: 'Bishnupur', Nuzividu: 'Nuzvid', Kagawada: 'Kagwad', Surapur: 'Shorapur',
  Betanati: 'Betnoti', 'Greater Chennai Corporation': 'Chennai',
};

const pairs = (text) => new Set(text.trim().split(/\s*;\s*/).map((p) => p.split('|').sort().join('|')));
/** Two places of one district whose names only look like two spellings of one. */
export const NOT_THE_SAME = pairs(`
  Nadendla|Nuzendla; Daporijo|Dumporijo; Laukaha|Laukahi; Madhepur|Madhwapur; Bastanar|Bastar; Dongargaon|Dongargarh; Vadnagar|Visnagar;
  Badsar|Barsar; Bhalla|Bhella; Talikota|Tikota; Cherthala|Cheruthana; Betul Bazar|Betul Nagar; Shajapur|Shujalpur; Mudkhed|Mukhed;
  Mahagaon|Maregaon; Padampur|Padmapur; Rajgarh|Ramgarh; Thedavur|Thevur; Amberpet|Ameerpet; Medipalli|Metpalli; Venkatapur|Venkatapuram;
  Nandipet|Navipet; Azamgarh|Azmatgarh; Sahanpur|Sahaspur; Krishnaganj|Krishnagar; Krishnaganj|Krishnanagar; Maradu|Marady
`);

/** An authority or a company's estate, or a ward of a city already listed: not a place. */
export const SKIP_BODIES = new Set([
  'East Delhi Municipal Corporation', 'North Delhi Municipal Corporation', 'South Delhi Municipal Corporation', 'Yeida', 'Gnida',
  'Hindalco Industries Ltd. Renukoot', 'Bengaluru Central City Corporation(Gba)', 'Bengaluru North City Corporation (Gba)',
  'Bengaluru South City Corporation (Gba)', 'Bengaluru West City Corporation (Gba)', 'Bengaluru East City Corporation', 'Greater Mumbai',
]);

const inState = (state, rows) => Object.entries(rows).map(([city, district]) => [city, [state, district === 1 ? city : district]]);
/** config/shipsFromCities.js, each city with the state and district it is in (1 = the district of the same name). */
export const OLD_CITIES = Object.fromEntries([
  ...inState('Andhra Pradesh', { Guntur: 1, Tirupati: 1, Vijayawada: 'NTR', Visakhapatnam: 1 }),
  ...inState('Assam', { Guwahati: 'Kamrup Metro' }),
  ...inState('Bihar', { Patna: 1 }),
  ...inState('Chandigarh', { Chandigarh: 1 }),
  ...inState('Chhattisgarh', { Bhilai: 'Durg', Raipur: 1 }),
  ...inState('Delhi', { Delhi: 'New Delhi' }),
  ...inState('Gujarat', {
    Ahmedabad: 1, Anand: 1, Bharuch: 1, Bhavnagar: 1, Gandhidham: 'Kutch', Gandhinagar: 1, Jamnagar: 1, Rajkot: 1, Surat: 1, Vadodara: 1, Vapi: 'Valsad',
  }),
  ...inState('Haryana', {
    Ambala: 1, Faridabad: 1, Gurugram: 1, Hisar: 1, Karnal: 1, Manesar: 'Gurugram', Panchkula: 1, Panipat: 1, Rohtak: 1, Sonipat: 1,
  }),
  ...inState('Himachal Pradesh', { Shimla: 1 }),
  ...inState('Jammu and Kashmir', { Jammu: 1, Srinagar: 1 }),
  ...inState('Jharkhand', { Dhanbad: 1, Jamshedpur: 'East Singhbhum', Ranchi: 1 }),
  ...inState('Karnataka', {
    Belagavi: 1, Bengaluru: 'Bengaluru Urban', Dharwad: 1, Hubballi: 'Dharwad', Mangaluru: 'Dakshina Kannada', Mysuru: 1,
  }),
  ...inState('Kerala', {
    Alappuzha: 1, Kannur: 1, Kochi: 'Ernakulam', Kollam: 1, Kottayam: 1, Kozhikode: 1, Malappuram: 1, Palakkad: 1, Thiruvananthapuram: 1, Thrissur: 1,
  }),
  ...inState('Madhya Pradesh', { Bhopal: 1, Gwalior: 1, Indore: 1, Jabalpur: 1, Ujjain: 1 }),
  ...inState('Maharashtra', {
    Aurangabad: 'Chhatrapati Sambhajinagar', Bhiwandi: 'Thane', Kolhapur: 1, Mumbai: 1, Nagpur: 1, Nashik: 1, 'Navi Mumbai': 'Thane', Pune: 1, Solapur: 1, Thane: 1,
  }),
  ...inState('Manipur', { Imphal: 'Imphal West' }),
  ...inState('Meghalaya', { Shillong: 'East Khasi Hills' }),
  ...inState('Odisha', { Bhubaneswar: 'Khordha', Cuttack: 1, Rourkela: 'Sundargarh' }),
  ...inState('Puducherry', { Puducherry: 1 }),
  ...inState('Punjab', { Amritsar: 1, Jalandhar: 1, Ludhiana: 1, Mohali: 'S.A.S. Nagar (Mohali)', Patiala: 1 }),
  ...inState('Rajasthan', { Ajmer: 1, Bikaner: 1, Jaipur: 1, Jodhpur: 1, Kota: 1, Udaipur: 1 }),
  ...inState('Tamil Nadu', {
    Chennai: 1, Coimbatore: 1, Erode: 1, Hosur: 'Krishnagiri', Madurai: 1, Salem: 1, Tiruchirappalli: 1, Tirunelveli: 1, Tiruppur: 1, Vellore: 1,
  }),
  ...inState('Telangana', { Hyderabad: 1, Warangal: 1 }),
  ...inState('Uttar Pradesh', {
    Agra: 1, Aligarh: 1, Bareilly: 1, Firozabad: 1, Ghaziabad: 1, Gorakhpur: 1, 'Greater Noida': 'Gautam Buddha Nagar', Jhansi: 1, Kanpur: 'Kanpur Nagar',
    Lucknow: 1, Mathura: 1, Meerut: 1, Moradabad: 1, Noida: 'Gautam Buddha Nagar', Prayagraj: 1, Saharanpur: 1, Varanasi: 1,
  }),
  ...inState('Uttarakhand', { Dehradun: 1, Haldwani: 'Nainital', Haridwar: 1, Roorkee: 'Haridwar', Rudrapur: 'Udham Singh Nagar' }),
  ...inState('West Bengal', { Asansol: 'Paschim Bardhaman', Durgapur: 'Paschim Bardhaman', Howrah: 1, Kolkata: 1, Siliguri: 'Darjeeling' }),
]);

/**
 * "District|State" → what a customer reads for it, where the district's own name is not a
 * place they would know or is not a place at all ("Central", "NTR"). "*" = the whole state.
 */
export const CUSTOMER_CITY = {
  '*|Delhi': 'Delhi', '*|Goa': 'Goa', '*|Chandigarh': 'Chandigarh',
  'Ernakulam|Kerala': 'Kochi',
  'NTR|Andhra Pradesh': 'Vijayawada', 'Sri Potti Sriramulu Nellore|Andhra Pradesh': 'Nellore', 'Dr. B.R. Ambedkar Konaseema|Andhra Pradesh': 'Konaseema',
  'Y.S.R. Kadapa|Andhra Pradesh': 'Kadapa', 'Alluri Sitharama Raju|Andhra Pradesh': 'Paderu', 'Sri Sathya Sai|Andhra Pradesh': 'Puttaparthi',
  'Annamayya|Andhra Pradesh': 'Madanapalle', 'Ananthapuramu|Andhra Pradesh': 'Anantapur',
  'Kamrup Metro|Assam': 'Guwahati', 'Kamrup|Assam': 'Guwahati',
  'Kutch|Gujarat': 'Kutch', 'Dangs|Gujarat': 'Dang',
  'East Singhbhum|Jharkhand': 'Jamshedpur', 'West Singhbhum|Jharkhand': 'Chaibasa',
  'Bengaluru Urban|Karnataka': 'Bengaluru', 'Bengaluru Rural|Karnataka': 'Bengaluru', 'Bengaluru South|Karnataka': 'Ramanagara',
  'Dakshina Kannada|Karnataka': 'Mangaluru', 'Uttara Kannada|Karnataka': 'Karwar',
  'Mumbai Suburban|Maharashtra': 'Mumbai', 'Chhatrapati Sambhajinagar|Maharashtra': 'Aurangabad',
  'Imphal East|Manipur': 'Imphal', 'Imphal West|Manipur': 'Imphal', 'East Khasi Hills|Meghalaya': 'Shillong',
  'Khordha|Odisha': 'Bhubaneswar',
  'S.A.S. Nagar (Mohali)|Punjab': 'Mohali', 'Shahid Bhagat Singh Nagar|Punjab': 'Nawanshahr',
  'The Nilgiris|Tamil Nadu': 'Ooty',
  'Ranga Reddy|Telangana': 'Hyderabad', 'Medchal Malkajgiri|Telangana': 'Hyderabad', 'Hanumakonda|Telangana': 'Warangal',
  'Gautam Buddha Nagar|Uttar Pradesh': 'Noida', 'Kanpur Nagar|Uttar Pradesh': 'Kanpur', 'Kanpur Dehat|Uttar Pradesh': 'Kanpur', 'Kheri|Uttar Pradesh': 'Lakhimpur Kheri',
  'Udham Singh Nagar|Uttarakhand': 'Rudrapur',
  'Paschim Bardhaman|West Bengal': 'Asansol', 'Purba Bardhaman|West Bengal': 'Bardhaman',
};
