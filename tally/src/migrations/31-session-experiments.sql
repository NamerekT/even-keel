-- v30 → v31 (BTN-2166). The CLI's A/B experiment id of a session: the service row `atis-latch` repeats before every
-- prompt and has no uuid, so `lines` never kept it. One row a value: '' is a session outside any experiment, no row at
-- all is a CLI too old to write the line. `first_seen` is the earliest moment the value was seen: the time of the row
-- after the latch, or before it at the end of a read chunk; null when neither had one. No foreign key: a machine's
-- rows and the backfill may come before the session's row.
create table if not exists session_experiments (
  session_id text not null,
  agent_id text not null default '',
  atis text not null,
  first_seen timestamptz,
  primary key (session_id, agent_id, atis)
);

create index if not exists session_experiments_atis on session_experiments (atis);
