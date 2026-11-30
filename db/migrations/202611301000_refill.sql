-- Refill (งานเภสัชกรรม): the pharmacy splits a visit's drugs into rounds before the doctor's appointment.
-- Calculations and limits are shared code: packages/shared/src/refill.ts. Nothing here writes to HOSxP.

-- The module row lets an admin choose the pharmacy's machines. It has no save-check rules: hosxp_form is the frame
-- inside the dispensing screen, which no save button's form class ever equals, so saves there are not checked.
insert into modules (code, label, hosxp_form, description) values
  ('Pharmacy', 'งานเภสัชกรรม', 'THOSxPDispensingEntryFrame',
   'แบ่งจ่ายยาเป็นงวด (refill): แบ่งจำนวนยาและเสนอวันนัดตามวันออกคลินิก ไม่มีการตรวจการบันทึก')
on conflict (code) do nothing;

-- One plan per visit. draft = saved, HOSxP not checked yet; verified = HOSxP has round 1's quantities.
create table refill_plans (
  id bigint generated always as identity primary key,
  vn text not null,
  hn text not null,
  start_date date not null,                      -- the visit day = round 1
  end_date date not null,                        -- the doctor's appointment, after the last round
  appointment_id integer not null,               -- HOSxP oapp.oapp_id of that appointment (booked by the nurse)
  status text not null default 'draft' check (status in ('draft', 'verified', 'cancelled')),
  machine_id bigint references machines(id) on delete set null,
  created_by text not null,                      -- HOSxP login that had the visit open (vn_lock)
  created_at timestamptz not null default now(),
  verified_by text,
  verified_at timestamptz,
  cancelled_by text,
  cancelled_at timestamptz,
  check (end_date > start_date)
);
create unique index refill_plans_open_vn_idx on refill_plans (vn) where status <> 'cancelled';
create index refill_plans_hn_idx on refill_plans (hn);

-- The order lines that are split, as they were before the split (HOSxP's qty becomes round 1's afterwards).
create table refill_plan_items (
  id bigint generated always as identity primary key,
  plan_id bigint not null references refill_plans(id) on delete cascade,
  order_guid text not null,                      -- HOSxP opitemrece.hos_guid
  icode text not null,
  drug_name text not null,
  units text not null,
  usage_text text not null,
  usage_code text,                               -- HOSxP drugusage code, to order the next rounds with
  per_day numeric(10, 3) not null check (per_day > 0),
  total_qty integer not null check (total_qty > 0),
  unique (plan_id, order_guid)
);

create table refill_rounds (
  plan_id bigint not null references refill_plans(id) on delete cascade,
  round_no smallint not null check (round_no between 1 and 5),
  due_date date not null,
  primary key (plan_id, round_no)
);
create index refill_rounds_due_idx on refill_rounds (due_date);

create table refill_round_items (
  item_id bigint not null references refill_plan_items(id) on delete cascade,
  plan_id bigint not null,
  round_no smallint not null,
  qty integer not null check (qty > 0),
  primary key (item_id, round_no),
  foreign key (plan_id, round_no) references refill_rounds(plan_id, round_no) on delete cascade
);
