create function public.admin_audit_b2c_worker_wake(p_trigger_id uuid) returns void
language plpgsql security definer set search_path='' set row_security=off as $$
begin
  perform public.require_staff('admin');
  if p_trigger_id is null then raise exception 'A trigger reference is required.'; end if;
  insert into public.audit_events(actor_id,source,action,table_name,record_id,changed_fields)
    values(auth.uid(),'user','manual_b2c_worker_wake','b2c_auto_queue',p_trigger_id::text,array[]::text[]);
end $$;
revoke all on function public.admin_audit_b2c_worker_wake(uuid) from public,anon;
grant execute on function public.admin_audit_b2c_worker_wake(uuid) to authenticated;

