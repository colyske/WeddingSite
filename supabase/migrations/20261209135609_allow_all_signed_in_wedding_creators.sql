-- Wedding workspaces belong to the signed-in creator, regardless of platform account role.
-- Keep the profile role unchanged; this only removes Client-only creation gates.
do $migration$
declare
  v_signature text;
  v_function regprocedure;
  v_definition text;
  v_updated text;
  v_old_guard text;
  v_new_guard constant text := 'if auth.uid() is null then';
begin
  foreach v_signature in array array[
    'public.create_wedding_draft(uuid,jsonb)',
    'public.create_wedding_from_starter(uuid,jsonb)',
    'public.create_deferred_wedding_starter(uuid,jsonb)',
    'public.create_wedding(text,text,date,text,text,integer,text[])'
  ] loop
    v_function := to_regprocedure(v_signature);
    if v_function is null then
      raise exception 'Required wedding creation function is missing: %', v_signature;
    end if;

    v_definition := pg_get_functiondef(v_function);
    if v_signature = 'public.create_wedding(text,text,date,text,text,integer,text[])' then
      v_old_guard := 'if auth.uid() is null or public.current_platform_role() not in (''client'', ''owner'') then';
    else
      v_old_guard := 'if auth.uid() is null or not coalesce(public.current_platform_role() in (''client'',''owner''),false) then';
    end if;

    v_updated := replace(v_definition, v_old_guard, v_new_guard);
    if v_updated = v_definition then
      if position(v_new_guard in v_definition) = 0 then
        raise exception 'Expected account-role guard was not found in %', v_signature;
      end if;
    else
      execute v_updated;
    end if;
  end loop;
end
$migration$;
