-- v27 → v28 (BTN-2039). The project of each response, stored: /stats computed it per query over every message, and the
-- planner estimated a filter by that computed project at one row instead of tens of thousands, which twice gave reads
-- nested loops (BTN-1357, BTN-2037). The hub's service fills the table with the same attribution (the root's
-- src/stats/attribution.ts) after each collector run and each machine's post, and marks the config it used in
-- tally_meta 'attribution'; a reader of another config computes the project itself. No foreign key: a refresh deletes
-- the rows of responses gone.
create table if not exists message_projects (
  message_id text primary key,
  task text,
  project text not null
);

create index if not exists message_projects_project on message_projects (project);
