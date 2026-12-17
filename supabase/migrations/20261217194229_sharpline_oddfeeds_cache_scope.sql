-- Explicit row scope for PostgREST sessions with pg-safeupdate enabled.
do $fix$
declare f text:=pg_get_functiondef('sharp.oddfeeds_finish(bigint,jsonb)'::regprocedure);
begin
 f:=replace(f,'leagues_at=stamp;', 'leagues_at=stamp where singleton;');
 f:=replace(f,'matches_at=stamp;', 'matches_at=stamp where singleton;');
 if position('leagues_at=stamp where singleton;' in f)=0 or position('matches_at=stamp where singleton;' in f)=0 then
    raise exception 'OddFeeds cache update was not recognized';
 end if;
 execute f;
end $fix$;
