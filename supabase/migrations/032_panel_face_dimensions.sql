-- Validate the final pair so one transaction may resize both faces together.
create or replace function seatback.check_panel_face_dimensions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
  face_index integer;
  target_panel uuid;
begin
  if tg_table_name = 'card_sides' then
    select card_id into owner_id from seatback.card_sides where id = new.id;
  else
    if tg_table_name = 'panel_crops' then
      target_panel := new.panel_id;
    else
      target_panel := new.id;
    end if;
    select s.card_id, p.panel_index into owner_id, face_index
      from seatback.card_panels p join seatback.card_sides s on s.id = p.side_id
      where p.id = target_panel;
  end if;
  if owner_id is null then return null; end if;

  -- Serialize even concurrent first crops on opposite sides. A real row write
  -- also forces a stale repeatable-read transaction to retry.
  update seatback.safety_cards set panel_count = panel_count where id = owner_id;
  if exists (
    select 1 from seatback.card_sides s
    join seatback.card_panels p on p.side_id = s.id
    join seatback.panel_crops c on c.panel_id = p.id
    where s.card_id = owner_id and (face_index is null or p.panel_index = face_index)
    group by p.panel_index
    having count(distinct s.side) > 1 and count(distinct (c.width, c.height)) > 1
  ) then
    raise exception 'Both faces of a panel must have identical crop width and height.'
      using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke all on function seatback.check_panel_face_dimensions() from public;

create constraint trigger panel_crop_size_pair
after insert or update of panel_id, width, height on seatback.panel_crops
deferrable initially deferred for each row execute function seatback.check_panel_face_dimensions();

create constraint trigger moved_panel_size_pair
after update of side_id, panel_index on seatback.card_panels
deferrable initially deferred for each row execute function seatback.check_panel_face_dimensions();

create constraint trigger moved_side_size_pairs
after update of card_id, side on seatback.card_sides
deferrable initially deferred for each row execute function seatback.check_panel_face_dimensions();
