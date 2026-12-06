-- Publish the reviewed layout only after all three derivatives of each crop exist.
create or replace function seatback.save_reviewed_panels(
  p_card uuid, p_layout jsonb, p_changes jsonb, p_expected_count integer
) returns text[]
language plpgsql security invoker set search_path = ''
as $$
declare
  change jsonb;
  crop jsonb;
  side_id_value uuid;
  panel_id_value uuid;
  old_paths text[];
  obsolete text[] := '{}';
  expected_paths text[];
  old_count integer;
  layout seatback.safety_cards;
begin
  if coalesce(seatback.caller_access(), '') not in ('admin', 'service') then
    raise exception 'Admin access required';
  end if;
  select panel_count into strict old_count from seatback.safety_cards where id = p_card for update;
  if coalesce(old_count, 0) <> p_expected_count then
    raise exception 'Panel count changed. Reopen the review.';
  end if;
  layout := jsonb_populate_record(null::seatback.safety_cards, p_layout);
  if layout.panel_count is null or layout.panel_count not between 1 and 128
     or layout.cover_spread_index not between 0 and layout.panel_count - 1 then
    raise exception 'Invalid panel layout';
  end if;

  for change in select value from jsonb_array_elements(p_changes) loop
    if (change->>'index')::integer not between 0 and layout.panel_count - 1 then
      raise exception 'Invalid panel index';
    end if;
    select id into strict side_id_value from seatback.card_sides
      where card_id = p_card and side::text = change->>'side';
    select id into panel_id_value from seatback.card_panels
      where side_id = side_id_value and panel_index = (change->>'index')::integer for update;
    select coalesce(array_agg(file_path order by file_path), '{}') into old_paths
      from seatback.panel_images where panel_id = panel_id_value;
    select coalesce(array_agg(value order by value), '{}') into expected_paths
      from jsonb_array_elements_text(change->'expectedPaths');
    if panel_id_value is distinct from (change->>'expectedId')::uuid or old_paths <> expected_paths then
      raise exception 'A panel changed. Reopen the review.';
    end if;
    obsolete := obsolete || old_paths;
    delete from seatback.panel_images where panel_id = panel_id_value;
    delete from seatback.panel_crops where panel_id = panel_id_value;

    crop := change->'crop';
    if crop = 'null'::jsonb then
      delete from seatback.card_panels where id = panel_id_value;
      continue;
    end if;
    if not exists (select 1 from seatback.card_scans
      where id = (crop->>'scan_id')::uuid and card_id = p_card) then
      raise exception 'Scan no longer belongs to this card';
    end if;
    if panel_id_value is null then
      insert into seatback.card_panels (side_id, panel_index)
        values (side_id_value, (change->>'index')::integer) returning id into panel_id_value;
    end if;
    insert into seatback.panel_crops (panel_id, scan_id, x, y, width, height, rotation_deg, scale)
      select panel_id_value, c.scan_id, c.x, c.y, c.width, c.height, c.rotation_deg, 1
      from jsonb_populate_record(null::seatback.panel_crops, crop) c;
    insert into seatback.panel_images (panel_id, variant, width_px, height_px, file_path)
      select panel_id_value, i.variant, i.width_px, i.height_px, i.file_path
      from jsonb_populate_recordset(null::seatback.panel_images, change->'images') i;
  end loop;

  update seatback.safety_cards set panel_count = layout.panel_count, is_booklet = layout.is_booklet,
    cover_side = layout.cover_side, cover_spread_index = layout.cover_spread_index,
    crop_width = layout.crop_width, crop_height = layout.crop_height where id = p_card;
  return obsolete;
end;
$$;
revoke all on function seatback.save_reviewed_panels(uuid,jsonb,jsonb,integer) from public, anon;
grant execute on function seatback.save_reviewed_panels(uuid,jsonb,jsonb,integer) to authenticated, service_role;
