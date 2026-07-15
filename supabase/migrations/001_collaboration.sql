-- Solyvra authenticated team collaboration schema.
-- Run in a new Supabase project. The browser must use only the publishable key;
-- every exposed table below is protected by row-level security.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    display_name text not null check (char_length(display_name) between 1 and 60),
    job_title text not null default 'Scout' check (char_length(job_title) <= 50),
    region text not null default '' check (char_length(region) <= 60),
    avatar_color text not null default '#5267ff' check (avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null check (char_length(name) between 1 and 80),
    slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
    created_by uuid not null references public.profiles(id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.organization_members (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    user_id uuid not null references public.profiles(id) on delete cascade,
    role text not null default 'scout' check (role in ('owner', 'admin', 'scout', 'analyst', 'viewer')),
    status text not null default 'active' check (status in ('active', 'suspended')),
    joined_at timestamptz not null default now(),
    primary key (organization_id, user_id)
);

create table if not exists public.recruitment_rooms (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    name text not null check (char_length(name) between 1 and 80),
    sport text not null default 'all' check (sport in ('all', 'football', 'basketball')),
    role_brief text not null default '' check (char_length(role_brief) <= 100),
    brief text not null default '' check (char_length(brief) <= 500),
    age_range text not null default '' check (char_length(age_range) <= 40),
    budget text not null default '' check (char_length(budget) <= 60),
    deadline date,
    status text not null default 'active' check (status in ('active', 'archived')),
    created_by uuid not null default auth.uid() references public.profiles(id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (id, organization_id)
);

create table if not exists public.player_pipeline (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    room_id uuid not null,
    player_key text not null check (char_length(player_key) between 1 and 180),
    player_snapshot jsonb not null default '{}'::jsonb,
    stage text not null default 'discovering' check (stage in ('discovering', 'review', 'priority', 'contact')),
    priority text not null default 'normal' check (priority in ('monitor', 'normal', 'high', 'urgent')),
    assignee_id uuid references public.profiles(id) on delete set null,
    due_at date,
    updated_by uuid not null default auth.uid() references public.profiles(id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (room_id, player_key),
    foreign key (room_id, organization_id) references public.recruitment_rooms(id, organization_id) on delete cascade,
    check (char_length(coalesce(player_snapshot->>'name', '')) between 1 and 100),
    check (player_snapshot->>'sport' in ('football', 'basketball'))
);

create table if not exists public.discussion_messages (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    room_id uuid not null,
    subject_type text not null check (subject_type in ('room', 'player')),
    subject_key text not null check (char_length(subject_key) between 1 and 180),
    subject_snapshot jsonb not null default '{}'::jsonb,
    author_id uuid not null default auth.uid() references public.profiles(id),
    body text not null check (char_length(btrim(body)) between 1 and 1200),
    created_at timestamptz not null default now(),
    edited_at timestamptz,
    foreign key (room_id, organization_id) references public.recruitment_rooms(id, organization_id) on delete cascade
);

create table if not exists public.activity_events (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    room_id uuid,
    actor_id uuid not null references public.profiles(id),
    event_type text not null check (char_length(event_type) between 1 and 60),
    player_key text not null default '' check (char_length(player_key) <= 180),
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    foreign key (room_id, organization_id) references public.recruitment_rooms(id, organization_id) on delete cascade
);

create table if not exists public.organization_invites (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    token uuid not null unique default gen_random_uuid(),
    role text not null default 'scout' check (role in ('admin', 'scout', 'analyst', 'viewer')),
    created_by uuid not null references public.profiles(id),
    expires_at timestamptz not null default (now() + interval '7 days'),
    accepted_by uuid references public.profiles(id),
    accepted_at timestamptz,
    created_at timestamptz not null default now()
);

create index if not exists organization_members_user_idx on public.organization_members(user_id, status);
create index if not exists rooms_org_idx on public.recruitment_rooms(organization_id, status);
create index if not exists pipeline_org_room_idx on public.player_pipeline(organization_id, room_id, stage);
create index if not exists pipeline_assignee_idx on public.player_pipeline(organization_id, assignee_id) where assignee_id is not null;
create index if not exists messages_subject_idx on public.discussion_messages(organization_id, room_id, subject_type, subject_key, created_at);
create index if not exists activity_org_created_idx on public.activity_events(organization_id, created_at desc);
create index if not exists invites_token_idx on public.organization_invites(token) where accepted_at is null;

create or replace function public.is_org_member(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.organization_members
        where organization_id = target_organization_id
          and user_id = auth.uid()
          and status = 'active'
    );
$$;

create or replace function public.has_org_role(target_organization_id uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.organization_members
        where organization_id = target_organization_id
          and user_id = auth.uid()
          and status = 'active'
          and role = any(allowed_roles)
    );
$$;

revoke all on function public.is_org_member(uuid) from public;
revoke all on function public.has_org_role(uuid, text[]) from public;
grant execute on function public.is_org_member(uuid) to authenticated;
grant execute on function public.has_org_role(uuid, text[]) to authenticated;

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.recruitment_rooms enable row level security;
alter table public.player_pipeline enable row level security;
alter table public.discussion_messages enable row level security;
alter table public.activity_events enable row level security;
alter table public.organization_invites enable row level security;

create policy "profiles can be created by their owner"
on public.profiles for insert to authenticated
with check (id = auth.uid());

create policy "profiles can be read by self or teammates"
on public.profiles for select to authenticated
using (
    id = auth.uid()
    or exists (
        select 1
        from public.organization_members mine
        join public.organization_members theirs using (organization_id)
        where mine.user_id = auth.uid() and mine.status = 'active'
          and theirs.user_id = profiles.id and theirs.status = 'active'
    )
);

create policy "profiles can be updated by their owner"
on public.profiles for update to authenticated
using (id = auth.uid()) with check (id = auth.uid());

create policy "members can read their organizations"
on public.organizations for select to authenticated
using (public.is_org_member(id));

create policy "members can read organization membership"
on public.organization_members for select to authenticated
using (public.is_org_member(organization_id));

create policy "members can read recruitment rooms"
on public.recruitment_rooms for select to authenticated
using (public.is_org_member(organization_id));

create policy "admins can create recruitment rooms"
on public.recruitment_rooms for insert to authenticated
with check (public.has_org_role(organization_id, array['owner', 'admin']));

create policy "admins can update recruitment rooms"
on public.recruitment_rooms for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin']))
with check (public.has_org_role(organization_id, array['owner', 'admin']));

create policy "members can read the player pipeline"
on public.player_pipeline for select to authenticated
using (public.is_org_member(organization_id));

create policy "editors can add players"
on public.player_pipeline for insert to authenticated
with check (
    public.has_org_role(organization_id, array['owner', 'admin', 'scout', 'analyst'])
    and exists (
        select 1 from public.recruitment_rooms room
        where room.id = room_id and room.organization_id = organization_id
    )
);

create policy "editors can update players"
on public.player_pipeline for update to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'scout', 'analyst']))
with check (public.has_org_role(organization_id, array['owner', 'admin', 'scout', 'analyst']));

create policy "editors can remove players"
on public.player_pipeline for delete to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin', 'scout', 'analyst']));

create policy "members can read discussions"
on public.discussion_messages for select to authenticated
using (public.is_org_member(organization_id));

create policy "editors can post discussions"
on public.discussion_messages for insert to authenticated
with check (
    author_id = auth.uid()
    and public.has_org_role(organization_id, array['owner', 'admin', 'scout', 'analyst'])
);

create policy "authors can edit their discussions"
on public.discussion_messages for update to authenticated
using (author_id = auth.uid())
with check (author_id = auth.uid() and public.is_org_member(organization_id));

create policy "authors or admins can delete discussions"
on public.discussion_messages for delete to authenticated
using (author_id = auth.uid() or public.has_org_role(organization_id, array['owner', 'admin']));

create policy "members can read activity"
on public.activity_events for select to authenticated
using (public.is_org_member(organization_id));

create policy "admins can read active invites"
on public.organization_invites for select to authenticated
using (public.has_org_role(organization_id, array['owner', 'admin']));

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

create or replace function public.guard_collaboration_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_table_name = 'player_pipeline' then
        new.updated_by = auth.uid();
        if new.assignee_id is not null and not exists (
            select 1 from public.organization_members
            where organization_id = new.organization_id
              and user_id = new.assignee_id
              and status = 'active'
        ) then
            raise exception 'Assignee must be an active member of this organization';
        end if;
    elsif tg_table_name = 'discussion_messages' then
        new.author_id = auth.uid();
    end if;
    return new;
end;
$$;

create or replace function public.log_collaboration_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    target_organization uuid;
    target_room uuid;
    target_player_key text;
    target_snapshot jsonb;
    target_subject_type text;
    target_subject_key text;
    event_name text;
    detail_text text;
    player_name text;
begin
    if auth.uid() is null then
        if tg_op = 'DELETE' then return old; else return new; end if;
    end if;

    if tg_table_name = 'player_pipeline' then
        if tg_op = 'DELETE' then
            target_organization := old.organization_id;
            target_room := old.room_id;
            target_player_key := old.player_key;
            target_snapshot := old.player_snapshot;
        else
            target_organization := new.organization_id;
            target_room := new.room_id;
            target_player_key := new.player_key;
            target_snapshot := new.player_snapshot;
        end if;
        player_name := coalesce(target_snapshot->>'name', 'Player');
        event_name := case tg_op when 'INSERT' then 'player.shared' when 'DELETE' then 'player.removed' else 'pipeline.updated' end;
        detail_text := case tg_op
            when 'INSERT' then 'added to the recruitment room'
            when 'DELETE' then 'removed from the recruitment room'
            else 'updated the recruitment pipeline'
        end;
        insert into public.activity_events (organization_id, room_id, actor_id, event_type, player_key, metadata)
        values (target_organization, target_room, auth.uid(), event_name, target_player_key,
            jsonb_build_object('player_name', player_name, 'detail', detail_text));
    elsif tg_table_name = 'discussion_messages' and tg_op = 'INSERT' then
        target_organization := new.organization_id;
        target_room := new.room_id;
        target_subject_type := new.subject_type;
        target_subject_key := new.subject_key;
        player_name := coalesce(new.subject_snapshot->>'name', '');
        insert into public.activity_events (organization_id, room_id, actor_id, event_type, player_key, metadata)
        values (target_organization, target_room, auth.uid(), 'comment.added',
            case when target_subject_type = 'player' then target_subject_key else '' end,
            jsonb_build_object('player_name', player_name, 'detail',
                case when target_subject_type = 'room' then 'posted in the room discussion' else 'commented on a player' end));
    elsif tg_table_name = 'recruitment_rooms' and tg_op in ('INSERT', 'UPDATE') then
        insert into public.activity_events (organization_id, room_id, actor_id, event_type, metadata)
        values (new.organization_id, new.id, auth.uid(),
            case when tg_op = 'INSERT' then 'room.created' else 'room.updated' end,
            jsonb_build_object('detail', case when tg_op = 'INSERT' then 'created ' else 'updated ' end || new.name));
    end if;
    if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles
for each row execute function public.touch_updated_at();

drop trigger if exists organizations_touch_updated_at on public.organizations;
create trigger organizations_touch_updated_at before update on public.organizations
for each row execute function public.touch_updated_at();

drop trigger if exists rooms_touch_updated_at on public.recruitment_rooms;
create trigger rooms_touch_updated_at before update on public.recruitment_rooms
for each row execute function public.touch_updated_at();

drop trigger if exists pipeline_guard_actor on public.player_pipeline;
create trigger pipeline_guard_actor before insert or update on public.player_pipeline
for each row execute function public.guard_collaboration_actor();

drop trigger if exists messages_guard_actor on public.discussion_messages;
create trigger messages_guard_actor before insert or update on public.discussion_messages
for each row execute function public.guard_collaboration_actor();

drop trigger if exists pipeline_activity on public.player_pipeline;
create trigger pipeline_activity after insert or update or delete on public.player_pipeline
for each row execute function public.log_collaboration_activity();

drop trigger if exists messages_activity on public.discussion_messages;
create trigger messages_activity after insert on public.discussion_messages
for each row execute function public.log_collaboration_activity();

drop trigger if exists rooms_activity on public.recruitment_rooms;
create trigger rooms_activity after insert or update on public.recruitment_rooms
for each row execute function public.log_collaboration_activity();

create or replace function public.create_organization(workspace_name text, workspace_slug text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    organization_record public.organizations;
    room_record public.recruitment_rooms;
begin
    if auth.uid() is null then raise exception 'Authentication required'; end if;
    if char_length(btrim(workspace_name)) not between 1 and 80 then raise exception 'Invalid workspace name'; end if;
    if workspace_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then raise exception 'Invalid workspace slug'; end if;

    insert into public.profiles (id, display_name)
    values (auth.uid(), coalesce(nullif(split_part(coalesce(auth.jwt()->>'email', ''), '@', 1), ''), 'Team member'))
    on conflict (id) do nothing;

    insert into public.organizations (name, slug, created_by)
    values (btrim(workspace_name), workspace_slug, auth.uid())
    returning * into organization_record;

    insert into public.organization_members (organization_id, user_id, role)
    values (organization_record.id, auth.uid(), 'owner');

    insert into public.recruitment_rooms (organization_id, name, sport, role_brief, brief, created_by)
    values (organization_record.id, 'First-team recruitment', 'all', 'Priority position or roster need',
        'Turn player evidence into a clear, accountable team decision.', auth.uid())
    returning * into room_record;

    return jsonb_build_object('id', organization_record.id, 'name', organization_record.name,
        'slug', organization_record.slug, 'room_id', room_record.id);
end;
$$;

create or replace function public.create_organization_invite(target_organization_id uuid, member_role text default 'scout')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare invite_token uuid;
begin
    if not public.has_org_role(target_organization_id, array['owner', 'admin']) then
        raise exception 'Only workspace owners and admins can invite members';
    end if;
    if member_role not in ('admin', 'scout', 'analyst', 'viewer') then raise exception 'Invalid member role'; end if;
    insert into public.organization_invites (organization_id, role, created_by)
    values (target_organization_id, member_role, auth.uid()) returning token into invite_token;
    return invite_token;
end;
$$;

create or replace function public.accept_organization_invite(invite_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare invite_record public.organization_invites;
declare organization_record public.organizations;
begin
    if auth.uid() is null then raise exception 'Authentication required'; end if;
    select * into invite_record from public.organization_invites
    where token = invite_token and accepted_at is null and expires_at > now()
    for update;
    if not found then raise exception 'Invite is invalid, expired, or already used'; end if;

    insert into public.profiles (id, display_name)
    values (auth.uid(), coalesce(nullif(split_part(coalesce(auth.jwt()->>'email', ''), '@', 1), ''), 'Team member'))
    on conflict (id) do nothing;

    insert into public.organization_members (organization_id, user_id, role)
    values (invite_record.organization_id, auth.uid(), invite_record.role)
    on conflict (organization_id, user_id) do update set role = excluded.role, status = 'active';

    update public.organization_invites set accepted_by = auth.uid(), accepted_at = now()
    where id = invite_record.id;
    select * into organization_record from public.organizations where id = invite_record.organization_id;
    return jsonb_build_object('id', organization_record.id, 'name', organization_record.name, 'slug', organization_record.slug);
end;
$$;

revoke all on function public.create_organization(text, text) from public;
revoke all on function public.create_organization_invite(uuid, text) from public;
revoke all on function public.accept_organization_invite(uuid) from public;
grant execute on function public.create_organization(text, text) to authenticated;
grant execute on function public.create_organization_invite(uuid, text) to authenticated;
grant execute on function public.accept_organization_invite(uuid) to authenticated;

-- Private Realtime presence/broadcast authorization. The durable tables still
-- rely on their own RLS policies; Realtime is only a notification channel.
create or replace function public.realtime_topic_organization(topic text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
    if split_part(topic, ':', 1) <> 'organization' then return null; end if;
    return split_part(topic, ':', 2)::uuid;
exception when invalid_text_representation then return null;
end;
$$;

alter table realtime.messages enable row level security;

create policy "members can receive private organization realtime"
on realtime.messages for select to authenticated
using (public.is_org_member(public.realtime_topic_organization(realtime.topic())));

create policy "members can send private organization realtime"
on realtime.messages for insert to authenticated
with check (public.is_org_member(public.realtime_topic_organization(realtime.topic())));

alter publication supabase_realtime add table public.recruitment_rooms;
alter publication supabase_realtime add table public.player_pipeline;
alter publication supabase_realtime add table public.discussion_messages;
alter publication supabase_realtime add table public.activity_events;
alter publication supabase_realtime add table public.organization_members;
