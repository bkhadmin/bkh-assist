-- Refill appointments booked in HOSxP (apps/web/src/lib/refill/booking.ts). Booking is off by default (his-writer.ts).

-- booking = an attempt started and its result is not known yet; booked = every refill is in HOSxP.
alter table refill_plans drop constraint refill_plans_status_check;
alter table refill_plans add constraint refill_plans_status_check
  check (status in ('draft', 'verified', 'booking', 'booked', 'cancelled'));

alter table refill_plans
  add column booked_db text,                     -- HOSxP database written: oapp_id means nothing without it
  add column booked_by text,                     -- HOSxP login (oapp.app_user of the new rows)
  add column booked_at timestamptz,
  add constraint refill_plans_booked_check
    check (status not in ('booking', 'booked') or (booked_db is not null and booked_by is not null));

alter table refill_rounds
  add column hos_guid text unique,               -- oapp.hos_guid, chosen before booking so a retry finds its own rows
  add column oapp_id integer;                    -- oapp.oapp_id; null for round 1 (the visit itself) and until booked
