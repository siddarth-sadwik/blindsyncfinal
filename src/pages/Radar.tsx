import React from 'react';
import { ExploreFeedView } from '../components/ExploreFeedView';
import { BroadcastAudienceFilter, BroadcastItem, UserProfile } from '../types';

export interface RadarGenderTabOption {
  label: 'Boys Only' | 'Girls Only' | 'All Broadcasts';
  value: BroadcastAudienceFilter;
}

/**
 * Inspects the logged-in user's profile (`currentUser.gender`) and returns the
 * two mutually isolated toggle chips for the Radar feed:
 * - Male ('M' or 'male'): [ { label: 'Boys Only', value: 'boys_only' }, { label: 'All Broadcasts', value: 'all' } ]
 * - Female ('F' or 'female'): [ { label: 'Girls Only', value: 'girls_only' }, { label: 'All Broadcasts', value: 'all' } ]
 */
export function getRadarGenderTabsForUser(
  currentUser?: Pick<UserProfile, 'gender'> | { gender?: string | null }
): {
  defaultFilter: BroadcastAudienceFilter;
  tabs: RadarGenderTabOption[];
} {
  const raw = String(currentUser?.gender || 'MALE')
    .trim()
    .toLowerCase();

  if (raw === 'f' || raw === 'female') {
    return {
      defaultFilter: 'girls_only',
      tabs: [
        { label: 'Girls Only', value: 'girls_only' },
        { label: 'All Broadcasts', value: 'all' },
      ],
    };
  }

  return {
    defaultFilter: 'boys_only',
    tabs: [
      { label: 'Boys Only', value: 'boys_only' },
      { label: 'All Broadcasts', value: 'all' },
    ],
  };
}

/**
 * Filters broadcasts for the Radar feed by:
 * 1. Active status (`item.status === 'active'` and `!item.completed`)
 * 2. Active expiry (`new Date(item.expires_at) > new Date()`)
 * 3. Mutual gender channel isolation (`boys_only` vs `girls_only` vs `all`)
 */
export function filterRadarBroadcasts(
  broadcasts: BroadcastItem[],
  currentUser: Pick<UserProfile, 'gender'> | { gender?: string | null },
  selectedAudienceFilter: BroadcastAudienceFilter
): BroadcastItem[] {
  const now = new Date();
  const rawGender = String(currentUser?.gender || 'MALE')
    .trim()
    .toLowerCase();
  const isFemale = rawGender === 'f' || rawGender === 'female';
  const isMale = !isFemale && (rawGender === 'm' || rawGender === 'male' || rawGender !== 'non-binary');

  return broadcasts.filter((item) => {
    if (item.completed) return false;
    if ((item.status || 'active') !== 'active') return false;
    if (item.expires_at && new Date(item.expires_at) <= now) return false;

    const audience: BroadcastAudienceFilter = item.audience_filter || 'all';
    if (isMale && audience === 'girls_only') return false;
    if (isFemale && audience === 'boys_only') return false;

    return audience === selectedAudienceFilter;
  });
}

export const Radar: React.FC<React.ComponentProps<typeof ExploreFeedView>> = (props) => {
  return <ExploreFeedView {...props} />;
};

export default Radar;
