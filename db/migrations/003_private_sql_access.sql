-- DocLens uses its own authenticated API. Hosted Postgres can grant its
-- Data API roles access to tables in public when those tables are created.
DO $$
DECLARE
  api_role name;
  private_tables constant text :=
    'public.users, public.sessions, public.documents, public.document_files, ' ||
    'public.chunks, public.ingestion_jobs, public.chats, public.messages, ' ||
    'public.notes, public.embedding_profile, public.schema_migrations';
BEGIN
  EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %s FROM PUBLIC', private_tables);

  FOR api_role IN
    SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %s FROM %I', private_tables, api_role);
  END LOOP;
END;
$$;
