-- Aggregate only offer observation times. This does not read or expose provider credentials.
create function sharp.book_updates() returns table(book text, stamp timestamptz, kind text)
language sql stable security definer set search_path='' as $$
 select l.book::text, max(coalesce(l.source_at,l.seen_at)), 'quote'::text
 from sharp.latest l where l.seen_at is not null group by l.book
 union all select 'PINNACLE',max(p.moved_at),'drop' from sharp.pinnfeed_drops p
$$;
revoke all on function sharp.book_updates() from public;
grant execute on function sharp.book_updates() to anon,authenticated;
notify pgrst,'reload schema';
