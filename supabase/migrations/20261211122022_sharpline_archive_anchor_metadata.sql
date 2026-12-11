-- An overlapping evidence window can reach the next phase of the same match.
-- Use a visible anchor's revision in the default metadata; every earlier and
-- later revision remains available by id for rendering each individual row.
do $migration$
declare
  previous text:=pg_get_functiondef('sharp.board_signal_archive(timestamptz,bigint,integer,bigint[],text,text,boolean,text,numeric)'::regprocedure);
  target text:='select distinct on(id) * from all_meta order by id,updated_at desc,revision desc';
  replacement text:='select distinct on(m.id) m.* from all_meta m order by m.id,exists(select 1 from page p where p.revision=m.revision) desc,m.updated_at desc,m.revision desc';
begin
  if position(target in previous)=0 then raise exception 'Unexpected board_signal_archive definition'; end if;
  execute replace(previous,target,replacement);
end;
$migration$;
