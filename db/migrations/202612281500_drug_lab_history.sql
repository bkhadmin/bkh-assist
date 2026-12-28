-- Drug labs: an item also applies when the patient was given the drug within the last history_months months
-- (opitemrece by hn), not only in the latest visit. 0 = the latest visit and HOSxP's drug box only.
alter table drug_lab_items
  add column history_months integer not null default 12 check (history_months between 0 and 120);
