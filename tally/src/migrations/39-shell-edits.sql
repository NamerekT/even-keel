-- v38 → v39 (BTN-2593). A shell call that changed files is an edit: `changed_files` names them as a file call's brief
-- names one; null — none, or the collector cannot tell.
alter table tool_calls add column if not exists changed_files text[];
