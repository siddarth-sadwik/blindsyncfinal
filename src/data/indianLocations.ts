export interface CityData {
  city: string;
  shortCode: string;
  areas: string[];
  popularVenues: string[];
}

export interface StateLocationData {
  state: string;
  cities: CityData[];
}

export const INDIAN_STATES_AND_CITIES: StateLocationData[] = [
  {
    state: 'Telangana',
    cities: [
      {
        city: 'Hyderabad',
        shortCode: 'HYD',
        areas: [
          'Tarnaka',
          'Habsiguda',
          'Secunderabad',
          'Gachibowli',
          'Jubilee Hills',
          'Banjara Hills',
          'Madhapur',
          'Kondapur',
          'Hitech City',
          'Begumpet',
          'Kukatpally',
          'Manikonda',
          'Uppal',
          'Himayatnagar',
          'Ameerpet',
          'Dilsukhnagar',
          'LB Nagar',
          'Sainikpuri',
          'Kompally',
          'Miyapur',
          'Tolichowki',
          'Mehdipatnam',
          'Malkajgiri',
          'Nagole',
          'Nacharam',
          'Ramanthapur',
          'Nallakunta',
          'Somajiguda',
          'Financial District',
          'Kokapet',
          'Narsingi',
          'Alwal',
          'AS Rao Nagar',
          'ECIL',
        ],
        popularVenues: ['Gachibowli Indoor Stadium', 'Cult.fit Gachibowli', 'Third Wave Coffee', 'Niloufer Cafe', 'AMB Cinemas'],
      },
      {
        city: 'Warangal',
        shortCode: 'WGL',
        areas: ['Hanamkonda', 'Kazipet', 'Subedari', 'Naimnagar'],
        popularVenues: ['DSA Indoor Stadium', 'NIT Fitness Arena', 'Brewberrys Cafe'],
      },
      {
        city: 'Nizamabad',
        shortCode: 'NZB',
        areas: ['Vinayak Nagar', 'Khaleelwadi', 'Subhash Nagar'],
        popularVenues: ['Officers Club Court', 'Gold Gym Vinayak Nagar'],
      },
    ],
  },
  {
    state: 'Karnataka',
    cities: [
      {
        city: 'Bengaluru',
        shortCode: 'BLR',
        areas: ['Indiranagar', 'Koramangala', 'HSR Layout', 'Whitefield', 'Jayanagar', 'JP Nagar', 'Bellandur', 'MG Road', 'Malleshwaram', 'Electronic City'],
        popularVenues: ['Cult.fit Indiranagar', 'Third Wave Coffee Koramangala', 'Play Arena Sarjapur', 'Cubbon Park', 'Rameshwaram Cafe'],
      },
      {
        city: 'Mysuru',
        shortCode: 'MYS',
        areas: ['Gokulam', 'Vijayanagar', 'Saraswathipuram', 'Jayalakshmipuram'],
        popularVenues: ['Chamundi Vihar Stadium', 'Cult.fit Mysuru', 'Depth N Green Cafe'],
      },
      {
        city: 'Mangaluru',
        shortCode: 'IXE',
        areas: ['Kadri', 'Bejai', 'Attavar', 'Surathkal'],
        popularVenues: ['Mangala Indoor Stadium', 'Pabba Ideal Cafe', 'Gold Gym Kadri'],
      },
    ],
  },
  {
    state: 'Maharashtra',
    cities: [
      {
        city: 'Mumbai',
        shortCode: 'BOM',
        areas: ['Bandra West', 'Andheri West', 'Powai', 'Lower Parel', 'Juhu', 'Colaba', 'Worli', 'Malad', 'Thane West', 'Navi Mumbai'],
        popularVenues: ['Cult.fit Bandra', 'Third Wave Coffee Pali Hill', 'Willows Pickleball', 'Prithvi Cafe', 'Marine Drive'],
      },
      {
        city: 'Pune',
        shortCode: 'PNQ',
        areas: ['Koregaon Park', 'Viman Nagar', 'Baner', 'Kothrud', 'Wakad', 'Hinjewadi', 'Aundh', 'Kalyani Nagar'],
        popularVenues: ['Cult.fit Baner', 'Balewadi Sports Complex', 'Third Wave KP', 'Irani Cafe Viman Nagar'],
      },
      {
        city: 'Nagpur',
        shortCode: 'NAG',
        areas: ['Dharampeth', 'Sadar', 'Civil Lines', 'Wardha Road', 'Manish Nagar'],
        popularVenues: ['Mankapur Indoor Stadium', 'Corridor Seven Coffee', 'Cult.fit Dharampeth'],
      },
    ],
  },
  {
    state: 'Delhi NCR',
    cities: [
      {
        city: 'New Delhi',
        shortCode: 'DEL',
        areas: ['Hauz Khas', 'Connaught Place', 'Saket', 'Vasant Kunj', 'Greater Kailash', 'Lajpat Nagar', 'Dwarka', 'Rohini'],
        popularVenues: ['Siri Fort Sports Complex', 'Cult.fit GK2', 'Blue Tokai Hauz Khas', 'PVR Director Cut'],
      },
      {
        city: 'Gurugram',
        shortCode: 'GGN',
        areas: ['CyberHub', 'Golf Course Road', 'Sector 29', 'Sohna Road', 'Galleria Market', 'Udyog Vihar'],
        popularVenues: ['Cult.fit Golf Course Rd', 'DLF CyberHub', 'Third Wave Galleria', 'Tau Devi Lal Stadium'],
      },
      {
        city: 'Noida',
        shortCode: 'NOI',
        areas: ['Sector 18', 'Sector 62', 'Sector 137', 'Greater Noida'],
        popularVenues: ['Noida Indoor Stadium', 'Cult.fit Sector 18', 'Roastery Coffee House'],
      },
    ],
  },
  {
    state: 'Tamil Nadu',
    cities: [
      {
        city: 'Chennai',
        shortCode: 'MAA',
        areas: ['Anna Nagar', 'Adyar', 'T. Nagar', 'Velachery', 'OMR', 'Besant Nagar', 'Nungambakkam', 'Alwarpet'],
        popularVenues: ['YMCA Nandanam', 'Cult.fit Anna Nagar', 'Beachville Coffee', 'Bessy Beach Turf'],
      },
      {
        city: 'Coimbatore',
        shortCode: 'CJB',
        areas: ['RS Puram', 'Peelamedu', 'Gandhipuram', 'Saibaba Colony', 'Saravanampatti'],
        popularVenues: ['Nehru Stadium', 'Cult.fit RS Puram', 'Brookefields Turf'],
      },
      {
        city: 'Madurai',
        shortCode: 'IXM',
        areas: ['Anna Nagar', 'KK Nagar', 'SS Colony'],
        popularVenues: ['Race Course Stadium', 'Talwalkars KK Nagar'],
      },
    ],
  },
  {
    state: 'Andhra Pradesh',
    cities: [
      {
        city: 'Visakhapatnam',
        shortCode: 'VTZ',
        areas: ['MVP Colony', 'Siripuram', 'Gajuwaka', 'Madhurawada', 'RK Beach', 'Seethammadhara'],
        popularVenues: ['Swarna Bharathi Indoor Stadium', 'Bean Board RK Beach', 'Gold Gym Siripuram'],
      },
      {
        city: 'Vijayawada',
        shortCode: 'VGA',
        areas: ['Benz Circle', 'MG Road', 'Gurunanak Colony', 'Bhavanipuram'],
        popularVenues: ['Dandamudi Rajagopala Rao Indoor Stadium', 'Verandah Coffee', 'Cult.fit Benz Circle'],
      },
      {
        city: 'Tirupati',
        shortCode: 'TIR',
        areas: ['Subhash Road', 'AIR Bypass Road', 'Korlagunta'],
        popularVenues: ['Srinivasa Sports Complex', 'Chai Sutta Bar AIR Bypass'],
      },
    ],
  },
  {
    state: 'Gujarat',
    cities: [
      {
        city: 'Ahmedabad',
        shortCode: 'AMD',
        areas: ['SG Highway', 'Satellite', 'Bodakdev', 'Navrangpura', 'Prahlad Nagar', 'Vastrapur'],
        popularVenues: ['ARA Club Sindhu Bhavan', 'Cult.fit Prahlad Nagar', 'Zen Cafe', 'Sabarmati Riverfront Sports'],
      },
      {
        city: 'Surat',
        shortCode: 'STV',
        areas: ['Vesu', 'Adajan', 'Piplod', 'City Light'],
        popularVenues: ['Pandit Dindayal Indoor Stadium', 'Meraki Coffee Vesu', 'Gold Gym Piplod'],
      },
      {
        city: 'Vadodara',
        shortCode: 'BDQ',
        areas: ['Alkapuri', 'Fatehgunj', 'Gotri', 'Akota'],
        popularVenues: ['Sama Indoor Sports Complex', 'Curators Coffee Alkapuri'],
      },
    ],
  },
  {
    state: 'West Bengal',
    cities: [
      {
        city: 'Kolkata',
        shortCode: 'CCU',
        areas: ['Salt Lake', 'New Town', 'Park Street', 'Ballygunge', 'Alipore', 'Jadavpur'],
        popularVenues: ['Salt Lake Stadium Complex', 'Roastery Coffee Ballygunge', 'Cult.fit Salt Lake', '8th Day Cafe'],
      },
      {
        city: 'Siliguri',
        shortCode: 'SLG',
        areas: ['Sevoke Road', 'Pradhan Nagar', 'Matigara'],
        popularVenues: ['Indoor Stadium Siliguri', 'Keventers Sevoke Rd'],
      },
    ],
  },
  {
    state: 'Rajasthan',
    cities: [
      {
        city: 'Jaipur',
        shortCode: 'JAI',
        areas: ['C-Scheme', 'Malviya Nagar', 'Vaishali Nagar', 'Mansarovar', 'Raja Park'],
        popularVenues: ['SMS Indoor Stadium', 'Curious Life Coffee C-Scheme', 'Cult.fit Vaishali Nagar', 'Tapri Central'],
      },
      {
        city: 'Udaipur',
        shortCode: 'UDR',
        areas: ['Fatehapura', 'Hiran Magri', 'Shobhagpura'],
        popularVenues: ['Gandhi Ground', 'Jheel Ginger Coffee'],
      },
    ],
  },
  {
    state: 'Uttar Pradesh',
    cities: [
      {
        city: 'Lucknow',
        shortCode: 'LKO',
        areas: ['Gomti Nagar', 'Hazratganj', 'Indira Nagar', 'Aliganj'],
        popularVenues: ['BBD Badminton Academy', 'Roastery Coffee Gomti Nagar', 'Cult.fit Hazratganj'],
      },
      {
        city: 'Kanpur',
        shortCode: 'KNU',
        areas: ['Swaroop Nagar', 'Civil Lines', 'Kakadeo'],
        popularVenues: ['Green Park Indoor Arena', 'Little Chef Civil Lines'],
      },
      {
        city: 'Varanasi',
        shortCode: 'VNS',
        areas: ['Lanka', 'Sigra', 'Assi Ghat'],
        popularVenues: ['BHU Sports Complex', 'Pizzeria Vaatika Assi'],
      },
    ],
  },
  {
    state: 'Kerala',
    cities: [
      {
        city: 'Kochi',
        shortCode: 'COK',
        areas: ['Kakkanad', 'Panampilly Nagar', 'Edappally', 'Fort Kochi', 'MG Road'],
        popularVenues: ['Regional Sports Centre Kadavanthra', 'French Toast Panampilly', 'Cult.fit Kakkanad'],
      },
      {
        city: 'Thiruvananthapuram',
        shortCode: 'TRV',
        areas: ['Technopark', 'Kowdiar', 'Vazhuthacaud', 'Kazhakkoottam'],
        popularVenues: ['Jimmy George Indoor Stadium', 'Eve Coffee Anayara'],
      },
    ],
  },
  {
    state: 'Punjab & Chandigarh',
    cities: [
      {
        city: 'Chandigarh',
        shortCode: 'IXC',
        areas: ['Sector 17', 'Sector 35', 'Sector 8', 'Mohali Phase 7', 'Panchkula'],
        popularVenues: ['Sector 42 Sports Complex', 'Third Wave Sector 7', 'Cult.fit Sector 26'],
      },
      {
        city: 'Ludhiana',
        shortCode: 'LUH',
        areas: ['Sarabha Nagar', 'Model Town', 'Civil Lines'],
        popularVenues: ['Guru Nanak Stadium', 'Belfrance Sarabha Nagar'],
      },
    ],
  },
  {
    state: 'Madhya Pradesh',
    cities: [
      {
        city: 'Indore',
        shortCode: 'IDR',
        areas: ['Vijay Nagar', 'Palasia', 'Bhawarkua', 'Saket Nagar'],
        popularVenues: ['Abhay Prashal Indoor Club', 'Chapter One Coffee', 'Gold Gym Vijay Nagar'],
      },
      {
        city: 'Bhopal',
        shortCode: 'BHO',
        areas: ['Arera Colony', 'MP Nagar', 'Kolar Road'],
        popularVenues: ['TT Nagar Stadium', 'Handcrafted Cafe Arera'],
      },
    ],
  },
  {
    state: 'Bihar & Jharkhand',
    cities: [
      {
        city: 'Patna',
        shortCode: 'PAT',
        areas: ['Boring Road', 'Kankarbagh', 'Bailey Road', 'Frazer Road'],
        popularVenues: ['Patliputra Sports Complex', 'Sardarbaksh Coffee Boring Rd'],
      },
      {
        city: 'Ranchi',
        shortCode: 'IXR',
        areas: ['Lalpur', 'Morabadi', 'Doranda'],
        popularVenues: ['Mega Sports Complex', 'Mocha Ranchi'],
      },
    ],
  },
  {
    state: 'Odisha & Assam',
    cities: [
      {
        city: 'Bhubaneswar',
        shortCode: 'BBI',
        areas: ['Patia', 'Saheed Nagar', 'Jayadev Vihar', 'Nayapalli'],
        popularVenues: ['Kalinga Stadium Indoor', 'Bocafe Patia', 'Cult.fit Saheed Nagar'],
      },
      {
        city: 'Guwahati',
        shortCode: 'GAU',
        areas: ['GS Road', 'Beltola', 'Six Mile', 'Zoo Road'],
        popularVenues: ['Nehru Stadium Guwahati', '11th Avenue Cafe'],
      },
    ],
  },
  {
    state: 'Goa & Uttarakhand',
    cities: [
      {
        city: 'Panaji / North Goa',
        shortCode: 'GOI',
        areas: ['Assagao', 'Anjuna', 'Panjim', 'Porvorim', 'Siolim'],
        popularVenues: ['Peddem Sports Complex', 'Babka Goa Assagao', 'G-Shot Coffee'],
      },
      {
        city: 'Dehradun',
        shortCode: 'DED',
        areas: ['Rajpur Road', 'Jakhan', 'Clement Town'],
        popularVenues: ['Parade Ground Arena', 'Ama Cafe Rajpur Rd'],
      },
    ],
  },
];

export function findCityInfo(stateCityStr: string): CityData {
  const cleaned = String(stateCityStr || '').trim().toLowerCase();
  if (cleaned) {
    for (const st of INDIAN_STATES_AND_CITIES) {
      for (const c of st.cities) {
        const formatted = `${st.state} / ${c.city}`.toLowerCase();
        if (
          formatted === cleaned ||
          cleaned.includes(c.city.toLowerCase()) ||
          c.areas.some((a) => cleaned.includes(a.toLowerCase()))
        ) {
          return c;
        }
      }
    }
  }
  return {
    city: cleaned ? stateCityStr.split('/').pop()!.trim() : 'Your City',
    shortCode: 'LOC',
    areas: ['Central Hub', 'Downtown', 'Main Street'],
    popularVenues: ['Third Wave Coffee', 'Cult.fit Arena', 'Central Sports Club'],
  };
}

/**
 * Resolves any raw city, state/city, or neighborhood string to its accurate
 * `"State / City"` label (e.g., `"Mumbai"` -> `"Maharashtra / Mumbai"`,
 * `"Indiranagar"` -> `"Karnataka / Bengaluru"`), without ever forcing
 * `"Telangana / "` onto non-Telangana cities.
 */
export function resolveStateCityLabel(
  rawCityOrStateCity?: string,
  rawArea?: string
): string {
  const input = String(rawCityOrStateCity || '').trim();
  const area = String(rawArea || '').trim();

  // 1. Check if input or area matches a known Indian State/City or Neighborhood
  const combined = `${input} ${area}`.toLowerCase();
  for (const st of INDIAN_STATES_AND_CITIES) {
    for (const c of st.cities) {
      const cityLower = c.city.toLowerCase();
      if (
        input.toLowerCase() === `${st.state} / ${c.city}`.toLowerCase() ||
        input.toLowerCase() === cityLower ||
        input.toLowerCase().endsWith(`/ ${cityLower}`) ||
        input.toLowerCase().startsWith(`${cityLower},`)
      ) {
        return `${st.state} / ${c.city}`;
      }
    }
  }

  for (const st of INDIAN_STATES_AND_CITIES) {
    for (const c of st.cities) {
      if (
        combined.includes(c.city.toLowerCase()) ||
        c.areas.some((a) => area.toLowerCase().includes(a.toLowerCase()))
      ) {
        return `${st.state} / ${c.city}`;
      }
    }
  }

  // 2. If already formatted as "State / City", normalize spacing and return
  if (input.includes('/')) {
    const parts = input
      .split('/')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      // Fix legacy "Telangana / <NonTelanganaCity>" records if present
      const possibleCity = parts[parts.length - 1];
      for (const st of INDIAN_STATES_AND_CITIES) {
        for (const c of st.cities) {
          if (c.city.toLowerCase() === possibleCity.toLowerCase()) {
            return `${st.state} / ${c.city}`;
          }
        }
      }
      return `${parts[0]} / ${parts[parts.length - 1]}`;
    }
  }

  if (input) {
    return input;
  }

  return 'Telangana / Hyderabad';
}

export function resolveAreaLabel(rawArea?: string, rawCity?: string): string {
  const cleaned = String(rawArea || '')
    .replace(/\s*•\s*Nearby\s*5KM\s*GPS/gi, '')
    .replace(/\s*•\s*Good\s*Cafe\/Bistro/gi, '')
    .trim();
  if (
    cleaned &&
    !/^nearby place to all/i.test(cleaned) &&
    !/^current city$/i.test(cleaned) &&
    !/^your city$/i.test(cleaned)
  ) {
    return cleaned;
  }
  const cityObj = findCityInfo(rawCity || '');
  return cityObj.areas[0] || cityObj.city || 'Central Hub';
}

