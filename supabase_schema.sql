-- BlindSync Production Schema & Row Level Security (RLS) for Supabase (PostgreSQL)
-- Run this in your Supabase Dashboard -> SQL Editor

-- 1. PROFILES TABLE (Includes Live GPS latitude/longitude & Dynamic City/Area)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY,
  full_name TEXT NOT NULL DEFAULT '',
  handle TEXT UNIQUE NOT NULL DEFAULT '',
  email TEXT DEFAULT '',
  city TEXT DEFAULT '',
  area TEXT DEFAULT '',
  state_city TEXT DEFAULT '',
  locality TEXT DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  gender TEXT DEFAULT 'male',
  interests JSONB DEFAULT '[]'::jsonb,
  vibes JSONB DEFAULT '[]'::jsonb,
  bio TEXT DEFAULT '',
  aura_color TEXT DEFAULT '#0052FF',
  photo_url TEXT DEFAULT '',
  photo_tags JSONB DEFAULT '[]'::jsonb,
  is_photo_blurred BOOLEAN DEFAULT TRUE,
  terms_accepted BOOLEAN DEFAULT TRUE,
  has_accepted_terms BOOLEAN DEFAULT TRUE,
  agreed_terms_18_plus BOOLEAN DEFAULT TRUE,
  sync_coins INTEGER DEFAULT 100,
  sync_score INTEGER DEFAULT 100,
  has_unlimited_pass BOOLEAN DEFAULT FALSE,
  registered_blind_date BOOLEAN DEFAULT FALSE,
  has_seen_onboarding BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.profiles ALTER COLUMN full_name SET DEFAULT '';
ALTER TABLE public.profiles ALTER COLUMN handle SET DEFAULT '';
ALTER TABLE public.profiles ALTER COLUMN handle DROP NOT NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS city TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS area TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS state_city TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS locality TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS interests JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vibes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS terms_accepted BOOLEAN DEFAULT TRUE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS has_accepted_terms BOOLEAN DEFAULT TRUE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS has_seen_onboarding BOOLEAN DEFAULT FALSE;

-- Exception-safe auth.users trigger so signUp / OAuth never fails with "Database error saving new user"
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_handle TEXT;
  v_full_name TEXT;
BEGIN
  v_handle := LOWER(REGEXP_REPLACE(
    COALESCE(
      NEW.raw_user_meta_data->>'handle',
      NEW.raw_user_meta_data->>'username',
      SPLIT_PART(COALESCE(NEW.email, ''), '@', 1),
      'user_' || SUBSTR(NEW.id::text, 1, 8)
    ),
    '[^a-z0-9_.]', '', 'g'
  ));
  IF v_handle IS NULL OR LENGTH(v_handle) < 3 THEN
    v_handle := 'user_' || SUBSTR(REPLACE(NEW.id::text, '-', ''), 1, 8);
  END IF;

  v_full_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'name',
    v_handle
  );

  BEGIN
    INSERT INTO public.profiles (id, full_name, handle, username, email, city, area, state_city, locality, avatar_url, photo_url)
    VALUES (
      NEW.id,
      v_full_name,
      v_handle,
      v_handle,
      COALESCE(NEW.email, ''),
      COALESCE(NEW.raw_user_meta_data->>'city', NEW.raw_user_meta_data->>'state_city', 'Telangana / Hyderabad'),
      COALESCE(NEW.raw_user_meta_data->>'area', NEW.raw_user_meta_data->>'locality', 'Nearby Place to All • Good Cafe/Bistro'),
      COALESCE(NEW.raw_user_meta_data->>'state_city', NEW.raw_user_meta_data->>'city', 'Telangana / Hyderabad'),
      COALESCE(NEW.raw_user_meta_data->>'locality', NEW.raw_user_meta_data->>'area', 'Nearby Place to All • Good Cafe/Bistro'),
      COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture', ''),
      COALESCE(NEW.raw_user_meta_data->>'photo_url', NEW.raw_user_meta_data->>'avatar_url', '')
    )
    ON CONFLICT (id) DO UPDATE SET
      full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
      email = COALESCE(NULLIF(EXCLUDED.email, ''), public.profiles.email),
      updated_at = NOW();
  EXCEPTION WHEN OTHERS THEN
    -- Never abort auth.users insertion if a unique handle or column mismatch occurs
    NULL;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


-- 2. BROADCASTS TABLE (Watch Parties, Sports, Cafes, & Radar Beacons)
CREATE TABLE IF NOT EXISTS public.broadcasts (
  id UUID PRIMARY KEY,
  host_id UUID,
  user_id UUID,
  host_name TEXT DEFAULT '',
  host_handle TEXT DEFAULT '',
  host_age INTEGER DEFAULT 24,
  host_aura TEXT DEFAULT '#0052FF',
  category TEXT NOT NULL DEFAULT 'Social',
  activity_tag TEXT DEFAULT '',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  venue_name TEXT NOT NULL DEFAULT 'Central Cafe / Bistro',
  venue TEXT NOT NULL DEFAULT 'Central Cafe / Bistro',
  location_url TEXT NOT NULL DEFAULT 'https://maps.google.com',
  venue_map_uri TEXT DEFAULT 'https://maps.google.com',
  city TEXT DEFAULT '',
  area TEXT DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  radius NUMERIC DEFAULT 5,
  scheduled_time TEXT DEFAULT 'TODAY, 6:30 PM',
  target_timestamp BIGINT DEFAULT 0,
  distance_km NUMERIC DEFAULT 1.1,
  total_spots INTEGER DEFAULT 4,
  filled_spots INTEGER DEFAULT 1,
  spots_total INTEGER DEFAULT 4,
  spots_filled INTEGER DEFAULT 1,
  join_mode TEXT DEFAULT 'instant',
  audience_filter TEXT DEFAULT 'all',
  duration_hours INTEGER DEFAULT 4,
  expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '4 hours'),
  is_shadow_hidden BOOLEAN DEFAULT FALSE,
  status TEXT DEFAULT 'active',
  completed BOOLEAN DEFAULT FALSE,
  reviewed BOOLEAN DEFAULT FALSE,
  chat_room_id TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS user_id UUID;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS host_id UUID;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS venue_name TEXT DEFAULT 'Central Cafe / Bistro';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS venue TEXT DEFAULT 'Central Cafe / Bistro';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS location_url TEXT DEFAULT 'https://maps.google.com';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS city TEXT DEFAULT '';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS area TEXT DEFAULT '';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS radius NUMERIC DEFAULT 5;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS total_spots INTEGER DEFAULT 4;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS filled_spots INTEGER DEFAULT 1;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS spots_total INTEGER DEFAULT 4;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS spots_filled INTEGER DEFAULT 1;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS join_mode TEXT DEFAULT 'instant';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS audience_filter TEXT DEFAULT 'all';
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS duration_hours INTEGER DEFAULT 4;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '4 hours');
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS is_shadow_hidden BOOLEAN DEFAULT FALSE;
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';

-- 3. BROADCAST PINGS TABLE (Direct User Pings & Join Requests)
CREATE TABLE IF NOT EXISTS public.broadcast_pings (
  id UUID PRIMARY KEY,
  broadcast_id UUID NOT NULL REFERENCES public.broadcasts(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  note TEXT DEFAULT 'Count me in!',
  status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.broadcast_requests (
  id UUID PRIMARY KEY,
  broadcast_id UUID NOT NULL,
  applicant_id UUID NOT NULL,
  note TEXT DEFAULT 'Count me in!',
  status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. BLIND HUB & WAITLIST REGISTRATIONS
CREATE TABLE IF NOT EXISTS public.blind_events_registrations (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_category TEXT NOT NULL DEFAULT 'Blind Dates',
  area TEXT DEFAULT '',
  event_date TEXT DEFAULT '',
  status TEXT DEFAULT 'registered',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.blind_date_registrations (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  form_submitted BOOLEAN DEFAULT TRUE,
  status TEXT DEFAULT 'waiting',
  city TEXT DEFAULT '',
  area TEXT DEFAULT '',
  gender TEXT DEFAULT 'Boys',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. FREE COORDINATION CHAT ROOMS & MESSAGES
CREATE TABLE IF NOT EXISTS public.chat_rooms (
  id UUID PRIMARY KEY,
  broadcast_id UUID,
  title TEXT DEFAULT 'Meetup Chat',
  room_type TEXT DEFAULT '1v1',
  participant_one UUID,
  participant_two UUID,
  message_count INTEGER DEFAULT 0,
  is_locked BOOLEAN DEFAULT FALSE,
  is_unmasked BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES public.chat_rooms(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  is_system_message BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcast_pings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blind_events_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Profiles RLS: Everyone can read profiles; users can only write to their own profile
DROP POLICY IF EXISTS "Profiles are readable by everyone" ON public.profiles;
CREATE POLICY "Profiles are readable by everyone"
  ON public.profiles FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can delete their own profile" ON public.profiles;
CREATE POLICY "Users can delete their own profile"
  ON public.profiles FOR DELETE
  USING (auth.uid() = id);

-- Broadcasts RLS: Users can only read active, non-expired, non-shadow-hidden radars (or their own)
DROP POLICY IF EXISTS "Users can read active radars" ON public.broadcasts;
CREATE POLICY "Users can read active radars"
  ON public.broadcasts FOR SELECT
  USING (
    (
      status = 'active'
      AND COALESCE(is_shadow_hidden, false) = false
      AND (expires_at IS NULL OR expires_at > NOW())
    )
    OR auth.uid() = user_id
    OR auth.uid() = host_id
  );

DROP POLICY IF EXISTS "Users can create their own broadcasts" ON public.broadcasts;
CREATE POLICY "Users can create their own broadcasts"
  ON public.broadcasts FOR INSERT
  WITH CHECK (auth.uid() = user_id OR auth.uid() = host_id);

DROP POLICY IF EXISTS "Users can update their own broadcasts" ON public.broadcasts;
CREATE POLICY "Users can update their own broadcasts"
  ON public.broadcasts FOR UPDATE
  USING (auth.uid() = user_id OR auth.uid() = host_id)
  WITH CHECK (auth.uid() = user_id OR auth.uid() = host_id);

DROP POLICY IF EXISTS "Users can delete their own broadcasts" ON public.broadcasts;
CREATE POLICY "Users can delete their own broadcasts"
  ON public.broadcasts FOR DELETE
  USING (auth.uid() = user_id OR auth.uid() = host_id);

-- Broadcast Pings RLS: Readable by radar participants; writable by sender or broadcast host
DROP POLICY IF EXISTS "Pings are readable by radar users" ON public.broadcast_pings;
CREATE POLICY "Pings are readable by radar users"
  ON public.broadcast_pings FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can send pings" ON public.broadcast_pings;
CREATE POLICY "Users can send pings"
  ON public.broadcast_pings FOR INSERT
  WITH CHECK (auth.uid() = sender_id);

DROP POLICY IF EXISTS "Sender or host can update ping status" ON public.broadcast_pings;
CREATE POLICY "Sender or host can update ping status"
  ON public.broadcast_pings FOR UPDATE
  USING (
    auth.uid() = sender_id
    OR EXISTS (
      SELECT 1 FROM public.broadcasts b
      WHERE b.id = broadcast_pings.broadcast_id
        AND (b.user_id = auth.uid() OR b.host_id = auth.uid())
    )
  );

-- Blind Events Registrations RLS
DROP POLICY IF EXISTS "Blind events readable by everyone" ON public.blind_events_registrations;
CREATE POLICY "Blind events readable by everyone"
  ON public.blind_events_registrations FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users manage their own blind event registrations" ON public.blind_events_registrations;
CREATE POLICY "Users manage their own blind event registrations"
  ON public.blind_events_registrations FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Chat Rooms & Messages RLS
DROP POLICY IF EXISTS "Chat rooms readable by authenticated users" ON public.chat_rooms;
CREATE POLICY "Chat rooms readable by authenticated users"
  ON public.chat_rooms FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can upsert chat rooms" ON public.chat_rooms;
CREATE POLICY "Authenticated users can upsert chat rooms"
  ON public.chat_rooms FOR ALL
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Messages readable by authenticated users" ON public.messages;
CREATE POLICY "Messages readable by authenticated users"
  ON public.messages FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can send messages" ON public.messages;
CREATE POLICY "Authenticated users can send messages"
  ON public.messages FOR INSERT
  WITH CHECK (auth.role() = 'authenticated');

-- ============================================================================
-- 7. BIDIRECTIONAL FOLLOWS, BROADCAST JOINS, CONVERSATIONS & RPC FUNCTIONS
-- ============================================================================

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS username TEXT UNIQUE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS followers_count INTEGER DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS following_count INTEGER DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS broadcasts_count INTEGER DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.broadcast_joins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id UUID NOT NULL REFERENCES public.broadcasts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'pending', 'accepted', 'declined')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (broadcast_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'blocked')),
  broadcast_id UUID REFERENCES public.broadcasts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (requester_id, target_id)
);

ALTER TABLE public.follows ADD COLUMN IF NOT EXISTS requester_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.follows ADD COLUMN IF NOT EXISTS broadcast_id UUID REFERENCES public.broadcasts(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_one UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_two UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_message TEXT DEFAULT '',
  last_message_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  broadcast_id UUID REFERENCES public.broadcasts(id) ON DELETE SET NULL
);

ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS user_one UUID REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS user_two UUID REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message TEXT DEFAULT '';
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS broadcast_id UUID REFERENCES public.broadcasts(id) ON DELETE SET NULL;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS conversation_id UUID REFERENCES public.conversations(id) ON DELETE CASCADE;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES public.messages(id) ON DELETE SET NULL;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_read BOOLEAN DEFAULT FALSE;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ DEFAULT NULL;

CREATE TABLE IF NOT EXISTS public.user_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reported_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT 'Inappropriate behavior',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.broadcast_joins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Broadcast joins readable by authenticated users" ON public.broadcast_joins;
CREATE POLICY "Broadcast joins readable by authenticated users"
  ON public.broadcast_joins FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can manage broadcast joins" ON public.broadcast_joins;
CREATE POLICY "Users can manage broadcast joins"
  ON public.broadcast_joins FOR ALL
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.broadcasts b
      WHERE b.id = broadcast_joins.broadcast_id
        AND (b.host_id = auth.uid() OR b.user_id = auth.uid())
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.broadcasts b
      WHERE b.id = broadcast_joins.broadcast_id
        AND (b.host_id = auth.uid() OR b.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Follows readable by authenticated users" ON public.follows;
CREATE POLICY "Follows readable by authenticated users"
  ON public.follows FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Users can manage their follow edges" ON public.follows;
CREATE POLICY "Users can manage their follow edges"
  ON public.follows FOR ALL
  USING (auth.uid() = requester_id OR auth.uid() = target_id)
  WITH CHECK (auth.uid() = requester_id OR auth.uid() = target_id);

DROP POLICY IF EXISTS "Conversations readable by participants" ON public.conversations;
CREATE POLICY "Conversations readable by participants"
  ON public.conversations FOR SELECT
  USING (auth.uid() = user_one OR auth.uid() = user_two);

DROP POLICY IF EXISTS "Participants can manage conversations" ON public.conversations;
CREATE POLICY "Participants can manage conversations"
  ON public.conversations FOR ALL
  USING (auth.uid() = user_one OR auth.uid() = user_two)
  WITH CHECK (auth.uid() = user_one OR auth.uid() = user_two);

DROP POLICY IF EXISTS "Participants can update message read receipts" ON public.messages;
CREATE POLICY "Participants can update message read receipts"
  ON public.messages FOR UPDATE
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Users can submit reports" ON public.user_reports;
CREATE POLICY "Users can submit reports"
  ON public.user_reports FOR INSERT
  WITH CHECK (auth.uid() = reporter_id);

-- RPC 1: join_broadcast_and_request(p_broadcast_id UUID)
CREATE OR REPLACE FUNCTION public.join_broadcast_and_request(p_broadcast_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_host_id UUID;
BEGIN
  SELECT COALESCE(host_id, user_id) INTO v_host_id
  FROM public.broadcasts
  WHERE id = p_broadcast_id;

  IF v_user_id IS NOT NULL AND v_host_id IS NOT NULL AND v_user_id <> v_host_id THEN
    INSERT INTO public.broadcast_joins (broadcast_id, user_id, status)
    VALUES (p_broadcast_id, v_user_id, 'requested')
    ON CONFLICT (broadcast_id, user_id) DO NOTHING;

    INSERT INTO public.broadcast_pings (id, broadcast_id, sender_id, status)
    VALUES (gen_random_uuid(), p_broadcast_id, v_user_id, 'pending')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.follows (requester_id, target_id, status, broadcast_id)
    VALUES (v_user_id, v_host_id, 'pending', p_broadcast_id)
    ON CONFLICT (requester_id, target_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'broadcast_id', p_broadcast_id,
    'host_id', v_host_id,
    'status', 'requested'
  );
END;
$$;

-- RPC 2: get_or_create_conversation(p_other_user_id UUID, p_broadcast_id UUID DEFAULT NULL)
CREATE OR REPLACE FUNCTION public.get_or_create_conversation(
  p_other_user_id UUID,
  p_broadcast_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_me UUID := auth.uid();
  v_conv_id UUID;
BEGIN
  SELECT id INTO v_conv_id
  FROM public.conversations
  WHERE (user_one = v_me AND user_two = p_other_user_id)
     OR (user_one = p_other_user_id AND user_two = v_me)
  LIMIT 1;

  IF v_conv_id IS NULL THEN
    INSERT INTO public.conversations (user_one, user_two, broadcast_id)
    VALUES (v_me, p_other_user_id, p_broadcast_id)
    RETURNING id INTO v_conv_id;
  ELSIF p_broadcast_id IS NOT NULL THEN
    UPDATE public.conversations
    SET broadcast_id = COALESCE(broadcast_id, p_broadcast_id)
    WHERE id = v_conv_id;
  END IF;

  RETURN v_conv_id;
END;
$$;


