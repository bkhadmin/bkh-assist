-- Drug labs (งานเภสัชกรรม): an admin pairs a drug with the labs a pharmacist should see before giving it, e.g.
-- metformin + eGFR. When the patient's latest visit has the drug (saved in opitemrece, or typed in HOSxP's drug box)
-- the agent's top bar shows a badge that opens the labs' last `result_count` reported results as a trend chart.

create table drug_lab_items (
  id bigint generated always as identity primary key,
  drug text not null,                        -- matched case-insensitively inside drugitems.name or generic_name, e.g. 'metformin'
  lab_codes text[] not null,                 -- lab_items_code, digits only (validated by the admin action)
  result_count integer not null default 5 check (result_count between 1 and 20),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cardinality(lab_codes) between 1 and 10)
);

-- Example from the request: metformin needs eGFR (lab_items_code 921).
insert into drug_lab_items (drug, lab_codes) values ('metformin', array['921']);
