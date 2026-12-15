select jsonb_pretty(jsonb_build_object(
  'tables', (select jsonb_agg(jsonb_build_object(
      'table', c.relname, 'rls', c.relrowsecurity,
      'columns', (select jsonb_agg(jsonb_build_object(
          'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
          'not_null', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid),
          'identity', nullif(a.attidentity, '')) order by a.attnum)
        from pg_attribute a
        left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
    ) order by c.relname)
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')),
  'constraints', (select jsonb_agg(jsonb_build_object(
      'table', conrelid::regclass::text, 'name', conname, 'def', pg_get_constraintdef(oid))
      order by conrelid::regclass::text, conname)
    from pg_constraint where connamespace = 'public'::regnamespace),
  'indexes', (select jsonb_agg(indexdef order by tablename, indexname)
    from pg_indexes where schemaname = 'public'
      and indexname not in (select conname from pg_constraint)),
  'policies', (select jsonb_agg(jsonb_build_object(
      'table', tablename, 'name', policyname, 'cmd', cmd, 'permissive', permissive,
      'roles', roles, 'using', qual, 'check', with_check) order by tablename, policyname)
    from pg_policies where schemaname = 'public'),
  'functions', (select jsonb_agg(jsonb_build_object('name', p.proname, 'def', pg_get_functiondef(p.oid))
      order by p.proname)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')),
  'triggers', (select jsonb_agg(pg_get_triggerdef(t.oid) order by t.tgname)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace) and not t.tgisinternal),
  'views', (select jsonb_agg(jsonb_build_object('name', viewname, 'def', definition) order by viewname)
    from pg_views where schemaname = 'public'),
  'grants', (select jsonb_agg(jsonb_build_object('table', table_name, 'role', grantee, 'privileges', privs)
      order by table_name, grantee)
    from (select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privs
          from information_schema.role_table_grants
          where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role')
          group by table_name, grantee) g),
  'function_acl', (select jsonb_agg(jsonb_build_object('name', p.proname, 'acl', p.proacl::text) order by p.proname)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')),
  'cron', (select jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule) order by jobname) from cron.job),
  'extensions', (select jsonb_agg(extname order by extname) from pg_extension)
)) as schema_prod;
