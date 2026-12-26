-- Visitor analytics. No cookies and no raw IP addresses are stored.
-- visitor_id is a hash of (secret salt + date + IP + browser), so it changes
-- every day and can't be turned back into an IP address.

CREATE TABLE IF NOT EXISTS views (
  id            TEXT PRIMARY KEY,   -- random id per page load, links "leave" data back
  ts            TEXT NOT NULL,      -- ISO time (UTC)
  day           TEXT NOT NULL,      -- YYYY-MM-DD (UTC)
  visitor_id    TEXT,
  path          TEXT,
  title         TEXT,
  referrer      TEXT,               -- full referring URL
  ref_host      TEXT,               -- e.g. google.com, linkedin.com
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  utm_term      TEXT,
  utm_content   TEXT,
  country       TEXT,
  region        TEXT,               -- state / province
  region_code   TEXT,
  city          TEXT,
  postal_code   TEXT,
  metro_code    TEXT,
  timezone      TEXT,
  latitude      REAL,               -- approximate (city-level)
  longitude     REAL,
  as_org        TEXT,               -- network owner: ISP, or the company on a corporate network
  asn           INTEGER,
  colo          TEXT,               -- Cloudflare data center
  browser       TEXT,
  os            TEXT,
  device        TEXT,               -- desktop / mobile / tablet
  user_agent    TEXT,
  language      TEXT,
  screen        TEXT,               -- e.g. 1920x1080
  viewport      TEXT,
  is_bot        INTEGER DEFAULT 0,
  engaged_sec   INTEGER,            -- time the tab was visible, filled on leave
  scroll_pct    INTEGER             -- deepest scroll, filled on leave
);
CREATE INDEX IF NOT EXISTS views_day ON views(day);
CREATE INDEX IF NOT EXISTS views_visitor ON views(visitor_id);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          TEXT NOT NULL,
  day         TEXT NOT NULL,
  view_id     TEXT,
  visitor_id  TEXT,
  name        TEXT,                 -- lead_open, lead_submit, cta_click, outbound_click, email_click, phone_click
  label       TEXT,
  path        TEXT
);
CREATE INDEX IF NOT EXISTS events_day ON events(day);
