-- v36 → v37. The rework label has no role any more (BTN-2278): `task_repeats` loses the column nobody reads.
-- `audit_tasks.rework` stays, as every `audit_*` column does: audit skills already installed select it.
-- `task_followups` keeps counting the tasks labelled so earlier.

drop view task_repeats;

create view task_repeats as
with st as (
  select * from session_tasks where task is not null
), stuck as (
  select st.task, count(*) as spans
  from spans sp
  join st on st.session_id = sp.session_id
  left join span_reasons sr on sr.span_id = sp.id
  where sr.reason is distinct from 'normal'
  group by st.task
)
select
  st.task,
  count(*) as sessions,
  count(*) filter (where s.launch_reason = 'relay') as relays,
  count(*) filter (where s.launch_reason = 'checkpoint') as checkpoints,
  count(*) filter (where s.launch_reason = 'restart') as restarts,
  coalesce(max(stuck.spans), 0) as spans,
  t.title, t.status, t.labels, t.related
from st
join sessions s on s.session_id = st.session_id
left join stuck on stuck.task = st.task
left join tasks t on t.task = st.task
group by st.task, t.title, t.status, t.labels, t.related;
