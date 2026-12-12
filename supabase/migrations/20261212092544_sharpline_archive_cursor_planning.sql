-- Inline the argument row so the archive cursor can use the existing time index.
-- Leave all predicates, page sizes, security settings and grants untouched.
do $archive_cursor$
declare
 previous text:=pg_get_functiondef('sharp.board_signal_archive(timestamptz,bigint,integer,bigint[],text,text,boolean,text,numeric)'::regprocedure);
begin
 if position('with args as materialized (' in previous)=0 then
    raise exception 'Unexpected archive definition';
 end if;
 execute replace(previous,'with args as materialized (','with args as not materialized (');
end $archive_cursor$;
