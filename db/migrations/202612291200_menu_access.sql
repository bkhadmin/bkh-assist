-- Who may use which grantable admin menu (drug-lab, rdu, rlu, refill), by Provider ID position or per user.
-- A user row for a menu replaces the position rows for that menu (it can also deny). Admins have every right,
-- and delete stays admin-only, so there is no can_delete column. Read on every request: changes apply at once.
create table menu_access (
  id bigint generated always as identity primary key,
  position text,                                              -- users.job_position / organizations[].job_position
  user_id bigint references users (id) on delete cascade,
  menu text not null,
  can_view boolean not null default false,
  can_add boolean not null default false,
  can_edit boolean not null default false,
  updated_at timestamptz not null default now(),
  check ((position is null) <> (user_id is null))
);
create unique index menu_access_position_menu on menu_access (position, menu) where position is not null;
create unique index menu_access_user_menu on menu_access (user_id, menu) where user_id is not null;
